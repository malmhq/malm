import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import type * as Fs from 'node:fs/promises';
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { sha256 } from '@malm/contracts';
import {
  controllerExecutionActionSchema,
  controllerSavedStoredHeadSchema,
} from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { Database } from '../../../apps/api/src/database/connection.ts';
import { commitControllerSavedGrade } from '../../../apps/api/src/evals/executions/controller/actions/saved-grade.ts';
import { stageControllerReportEvidence } from '../../../apps/api/src/evals/executions/controller/report/evidence.ts';
import {
  controllerSavedStore,
  uploadControllerSavedFiles,
} from '../../../apps/api/src/evals/executions/controller/saved/files.ts';
import { controllerSavedKey } from '../../../apps/api/src/evals/results/controller-saved.ts';
import { dbUrl, openDisposablePostgres } from '../../support/disposable-postgres.fixture.ts';
import { createFinishedExecution } from '../../support/finished-run.fixture.ts';
import { startFakeS3 } from '../../support/object-storage.fixture.ts';

// Only root may hand files to the runtime's group, and /proc exists only on Linux.
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof Fs>();
  return {
    ...fs,
    lstat: async (path: string) => Object.assign(await fs.lstat(path), { uid: 0 }),
    open: async (...input: Parameters<typeof fs.open>) =>
      Object.assign(await fs.open(...input), { chown: () => Promise.resolve() }),
  };
});
vi.mock('../../../apps/api/src/evals/executions/controller/runtime-directory.ts', () => ({
  reclaimTreeFromRuntime: vi.fn(),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/capture/files.ts', () => ({
  openCaptureFile: (directory: string, path: string) =>
    open(join(directory, path), constants.O_RDONLY),
}));

const bucket = 'transfer-transactions';
const { signal } = new AbortController();

describe.skipIf(!dbUrl)('files move without a database transaction for each one', () => {
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let controller: Database;
  let s3: Awaited<ReturnType<typeof startFakeS3>>;
  let directory: string;
  const seen = { transactions: 0, open: 0, openDuringTransfer: 0 };

  beforeAll(async () => {
    database = await openDisposablePostgres('transfer-transactions');
    controller = await database.connect('malm_controller');
    const transaction = controller.transaction.bind(controller);
    controller.transaction = async (...input) => {
      seen.transactions++;
      seen.open++;
      try {
        return await transaction(...input);
      } finally {
        seen.open--;
      }
    };
    s3 = await startFakeS3(bucket);
    directory = await mkdtemp(join(tmpdir(), 'malm-transfer-transactions-'));
  }, 60_000);
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
    await s3.close();
    await database.close();
  });

  /** The real store, noting whether a transaction is open when a file starts to move. */
  const watched = (onTransfer: (key: string) => unknown = () => undefined): ObjectStore => {
    const moving = async <T>({ key }: { key: string }, work: () => Promise<T>) => {
      seen.openDuringTransfer = Math.max(seen.openDuringTransfer, seen.open);
      await onTransfer(key);
      return work();
    };
    return {
      ...s3.store,
      readVerified: (...input) => moving(input[0], () => s3.store.readVerified(...input)),
      verify: (...input) => moving(input[0], () => s3.store.verify(...input)),
      writeStaging: (...input) => moving(input[0], () => s3.store.writeStaging(...input)),
      seal: (...input) => moving(input[0], () => s3.store.seal(...input)),
    };
  };
  const counted = async (work: () => Promise<unknown>) => {
    Object.assign(seen, { transactions: 0, openDuringTransfer: 0 });
    await work();
    return { transactions: seen.transactions, openDuringTransfer: seen.openDuringTransfer };
  };

  const finish = (
    trials: number,
    stage?: NonNullable<Parameters<typeof createFinishedExecution>[0]['stage']>,
  ) =>
    createFinishedExecution({
      admin: database.admin,
      controller,
      store: s3.store,
      bucket,
      orgId: randomUUID(),
      settings: { repetitions: trials / 2 },
      ...(stage ? { stage } : {}),
    });
  type Staging = Parameters<NonNullable<Parameters<typeof finish>[1]>>[0];
  const stageEvidence = async ({ summary, directory: target }: Staging, store: ObjectStore) => {
    await mkdir(target, { recursive: true });
    expect(
      await stageControllerReportEvidence({
        pool: controller,
        store,
        bucket,
        summary,
        directory: target,
        diskBytes: 128 * 1024 ** 2,
        signal,
      }),
    ).toBe(true);
  };

  test.each([8, 32])('stages the report evidence of %i trials in four', async (trials) => {
    let count;
    await finish(trials, async (input) => {
      count = await counted(() => stageEvidence(input, watched()));
    });
    expect(count).toStrictEqual({ transactions: 4, openDuringTransfer: 0 });
  });

  // Two trials have six files to copy.
  test.each([
    { when: 'before the files are copied', copied: 0, staged: false },
    { when: 'in the middle of the file copy', copied: 4, staged: true },
  ])('a controller that lost the report $when cannot commit it', async ({ copied, staged }) => {
    let execution = '';
    const progress = { copies: 0, taken: false, staged: false };
    await expect(
      finish(2, async (input) => {
        execution = input.summary.execution_id;
        await stageEvidence(
          input,
          watched(async (key) => {
            progress.copies += Number(key.includes('/objects/'));
            if (!progress.taken && progress.copies >= copied) {
              progress.taken = true;
              await database.admin.execute(sql`UPDATE malm.execution_states
                SET action=jsonb_set(action,'{scope,controller_id}',to_jsonb(${randomUUID()}::text))
                WHERE execution_id=${execution}::uuid`);
            }
          }),
        );
        progress.staged = true;
      }),
    ).rejects.toMatchObject({ code: 'EXECUTION_ACTION_STALE' });
    // A loss during the copy is only noticed by the commit, after every file is staged.
    expect(progress).toMatchObject({ taken: true, staged });
    expect(progress.copies > copied).toBe(staged);
    const { rows } = await database.admin.execute(sql`SELECT e.status,s.result_head
      FROM malm.executions e JOIN malm.execution_states s ON s.execution_id=e.id
      WHERE e.id=${execution}::uuid`);
    expect(rows).toStrictEqual([{ status: 'finalizing', result_head: null }]);
  });

  /** A review whose reviewer stopped, with `count` new files to save. */
  const review = async (count: number) => {
    const run = await finish(2);
    const trial = run.trialIds[0] ?? '';
    const { rows } = await database.admin.execute(sql`INSERT INTO malm.trial_actions
      (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint,
       automatic_action,created_at)
      SELECT a.execution_id,a.request_id,a.trial_id,a.org_id,1,'review','requested',uuidv7(),
        a.checkpoint,(s.action-'report')||jsonb_build_object('phase','saved','state','requested',
          'automatic_trial_id',a.trial_id,'saved',jsonb_build_object('active',false)),now()
      FROM malm.attempts a JOIN malm.execution_states s ON s.execution_id=a.execution_id
      WHERE a.execution_id=${run.executionId}::uuid AND a.trial_id=${trial}
      RETURNING automatic_action,grade_id,native_checkpoint->>'sha256' AS source`);
    const { scope } = controllerExecutionActionSchema.parse(rows[0]?.['automatic_action']);
    const target = await mkdtemp(join(directory, 'review-'));
    const files = await Promise.all(
      Array.from({ length: count }, async (_, index) => {
        const path = `file-${String(index)}`;
        const body = Buffer.from(`${trial} ${path}`);
        await writeFile(join(target, path), body);
        return { path, bytes: body.length, sha256: sha256(body) };
      }),
    );
    const storage = (store: ObjectStore) => ({
      pool: controller,
      store,
      config: { S3_BUCKET: bucket },
      scope,
    });
    const object = (file: (typeof files)[number]) => ({
      bucket,
      key: `${run.prefix}/objects/${file.sha256}`,
      bytes: file.bytes,
      sha256: file.sha256,
    });
    const upload = (store: ObjectStore) =>
      uploadControllerSavedFiles(
        storage(store),
        { directory: target, files, staging: undefined, trial },
        signal,
      );
    const readBack = async (store: ObjectStore) => {
      const pinned = controllerSavedStore(storage(store), { files, trial });
      for (const file of [...files, ...files]) {
        await pinned.verify(object(file), signal);
      }
    };
    const commit = () => {
      const attempt = { trial_id: trial, attempt: 1 };
      const hash = 'b'.repeat(64);
      return commitControllerSavedGrade(
        controller,
        scope,
        controllerSavedStoredHeadSchema.parse({
          ...scope,
          ...attempt,
          protocol: 'controller_saved_trial_head_v1',
          grade_id: rows[0]?.['grade_id'],
          source_sha256: rows[0]?.['source'],
          checkpoint: { key: controllerSavedKey(scope, attempt, hash), sha256: hash, bytes: 1 },
          grade_sha256: 'c'.repeat(64),
          verdict: 'passed',
        }),
      );
    };
    const state = async () => {
      const found = await database.admin.execute(sql`SELECT state,outcome IS NULL AS unsaved
        FROM malm.trial_actions WHERE execution_id=${run.executionId}::uuid`);
      return found.rows[0];
    };
    return { execution: run.executionId, files, object, upload, readBack, commit, state };
  };

  test('saves a review of 40 files with one for each group and one to read them back', async () => {
    const { upload, readBack, commit, state } = await review(40);
    expect(await counted(() => upload(watched()))).toStrictEqual({
      transactions: 3,
      openDuringTransfer: 0,
    });
    expect(await counted(() => readBack(watched()))).toStrictEqual({
      transactions: 1,
      openDuringTransfer: 0,
    });
    await commit();
    expect(await state()).toStrictEqual({ state: 'verified', unsaved: false });
  });

  test('a failed upload in a group leaves the review unsaved, and a retry saves it', async () => {
    const { files, object, upload, readBack, commit, state } = await review(20);
    const store = watched();
    const failing: ObjectStore = {
      ...store,
      writeStaging: (input, source, abort) => {
        if (input.sha256 === files[3]?.sha256) {
          source.destroy();
          return Promise.reject(new Error('storage lost it'));
        }
        return store.writeStaging(input, source, abort);
      },
    };
    await expect(upload(failing)).rejects.toThrow('storage lost it');
    expect(await state()).toStrictEqual({ state: 'requested', unsaved: true });
    // The failed file is not sealed, and the next group never started.
    const sealed = new Set(s3.keys());
    expect(files.filter((file) => !sealed.has(object(file).key))).toStrictEqual([
      files[3],
      ...files.slice(16),
    ]);

    await upload(store);
    await readBack(store);
    await commit();
    expect(await state()).toStrictEqual({ state: 'verified', unsaved: false });
  });

  test.each([
    {
      name: 'cancelled',
      change: (execution: string) => sql`UPDATE malm.executions SET status='stopping',
        cancel_requested_at=now(),cancel_requested_by_kind='api-key',cancel_requested_by_id='key_test'
        WHERE id=${execution}::uuid`,
    },
    {
      name: 'taken by another controller',
      change: (execution: string) => sql`UPDATE malm.trial_actions
        SET automatic_action=jsonb_set(automatic_action,'{scope,controller_id}',
          to_jsonb(${randomUUID()}::text)) WHERE execution_id=${execution}::uuid`,
    },
  ])('a review $name while its files are read back is not saved', async ({ change }) => {
    const { execution, upload, readBack, commit, state } = await review(4);
    await upload(s3.store);
    let changed = false;
    await readBack(
      watched(async () => {
        if (!changed) {
          changed = true;
          await database.admin.execute(change(execution));
        }
      }),
    );
    await expect(commit()).rejects.toMatchObject({ status: 409 });
    expect(await state()).toStrictEqual({ state: 'requested', unsaved: true });
  });
});
