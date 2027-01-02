import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import type * as Fs from 'node:fs/promises';
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { canonicalJson, parseJson, sha256, toJsonValue } from '@malm/contracts';
import {
  analysisCheckpointSchema,
  controllerExecutionCheckpointSchema,
  hostedEvalConfigSchema,
} from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { Database } from '../../../apps/api/src/database/connection.ts';
import { analysisRowSchema } from '../../../apps/api/src/evals/analysis/analysis.schema.ts';
import {
  analysisControllerScope,
  claimAnalysis,
  finishAnalysis,
  grantAnalysisTransfer,
} from '../../../apps/api/src/evals/analysis/controller.ts';
import { analysisPrefix } from '../../../apps/api/src/evals/analysis/artifacts.ts';
import { publishAnalysisOutput } from '../../../apps/api/src/evals/analysis/controller/output.ts';
import { stageAnalysisInputs } from '../../../apps/api/src/evals/analysis/controller/inputs.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { requeueAnalysis } from '../../../apps/api/src/evals/executions/controller/requeue-analysis.ts';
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

const bucket = 'analysis-transactions';
const { signal } = new AbortController();

describe.skipIf(!dbUrl)('an analysis moves files without a transaction for each group', () => {
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let controller: Database;
  let s3: Awaited<ReturnType<typeof startFakeS3>>;
  let root: string;
  const seen = { transactions: 0, open: 0, openDuringTransfer: 0, files: 0 };

  beforeAll(async () => {
    database = await openDisposablePostgres('analysis-transactions');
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
    root = await mkdtemp(join(tmpdir(), 'malm-analysis-transactions-'));
  }, 60_000);
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await s3.close();
    await database.close();
  });

  /** The real store, noting every evidence file and whether a transaction is open when it moves. */
  const watched = (onFile: () => unknown = () => undefined): ObjectStore => ({
    ...s3.store,
    readVerified: async (...input) => {
      seen.openDuringTransfer = Math.max(seen.openDuringTransfer, seen.open);
      if (input[0].key.includes('/objects/')) {
        seen.files++;
        await onFile();
      }
      return s3.store.readVerified(...input);
    },
  });
  const reset = () => Object.assign(seen, { transactions: 0, openDuringTransfer: 0, files: 0 });

  /** A claimed analysis of a finished run, as the controller holds it before it stages anything. */
  const claimed = async (trials: number) => {
    const run = await createFinishedExecution({
      admin: database.admin,
      controller,
      store: s3.store,
      bucket,
      orgId: randomUUID(),
      settings: { repetitions: trials / 2 },
    });
    const stored = await database.admin.execute(
      sql`SELECT config FROM malm.executions WHERE id=${run.executionId}::uuid`,
    );
    const config = hostedEvalConfigSchema.parse(stored.rows[0]?.['config']);
    const manifest = controllerExecutionCheckpointSchema.parse(
      parseJson(
        (await buffer(await s3.store.readVerified({ bucket, ...run.manifest }))).toString('utf8'),
      ),
    );
    const id = randomUUID();
    await database.admin.execute(sql`INSERT INTO malm.analyses(id,org_id,execution_id,request_id,
        request_sha256,source,reviewer_index,reviewer_agent,status,settings_sha256)
      VALUES(${id},${run.orgId},${run.executionId},${randomUUID()},${'a'.repeat(64)},
        ${JSON.stringify({ checkpoint: run.manifest, manifest, config })}::jsonb,0,
        ${JSON.stringify(config.agents.trials[0])}::jsonb,'queued',${'c'.repeat(64)})`);
    const read = async () => {
      const { rows } = await database.admin.execute(
        sql`SELECT * FROM malm.analyses WHERE id=${id}`,
      );
      return analysisRowSchema.parse(rows[0]);
    };
    const controllerId = randomUUID();
    const claim = async () => {
      const row = await claimAnalysis(controller, await read(), {
        controllerId,
        artifact: 'b'.repeat(64),
      });
      expect.assert(row);
      return row;
    };
    const state = join(root, id);
    const scope = analysisControllerScope(await claim(), controllerId);
    const work = join(
      state,
      'analyses',
      canonicalJson(toJsonValue(scope)).hash.slice(0, 32),
      'runtime',
    );
    const stage = async (store: ObjectStore) =>
      stageAnalysisInputs({
        pool: controller,
        store,
        bucket,
        row: await read(),
        directory: work,
        signal,
      });
    const controllerSettings = controllerConfig({ CONTROLLER_STATE_DIRECTORY: state });
    const requeue = () =>
      requeueAnalysis(controllerSettings, controller, { org_id: run.orgId, analysis_id: id });
    const charged = async () => {
      const { bytes, operations, status } = await read();
      return { bytes, operations, status };
    };
    return { id, read, claim, stage, requeue, charged };
  };

  // The page, its checkpoints, every evidence file, and the check that the source is current.
  test.each([8, 32])('stages the evidence of %i trials in four transactions', async (trials) => {
    const analysis = await claimed(trials);
    reset();
    await analysis.stage(watched());
    expect(seen).toStrictEqual({
      transactions: 4,
      open: 0,
      openDuringTransfer: 0,
      files: 3 * trials,
    });
    // One page, one checkpoint for each trial, and its files.
    expect(await analysis.charged()).toMatchObject({ operations: 1 + trials + 3 * trials });
  });

  test('a copy that fails partway starts again from zero and then passes', async () => {
    const analysis = await claimed(8);
    let copies = 0;
    await expect(
      analysis.stage(
        watched(() => {
          if (++copies === 5) {
            throw new Error('storage lost it');
          }
        }),
      ),
    ).rejects.toThrow('storage lost it');
    expect(await analysis.charged()).toMatchObject({ operations: 33, status: 'preparing' });

    expect(await analysis.requeue()).toBe(true);
    expect(await analysis.charged()).toStrictEqual({ bytes: 0, operations: 0, status: 'queued' });
    await analysis.claim();
    reset();
    await analysis.stage(watched());
    expect(seen.files).toBe(24);
    expect(await analysis.charged()).toMatchObject({ operations: 33, status: 'preparing' });
  });

  test('an analysis over its allowance stops with the same error before a file moves', async () => {
    const analysis = await claimed(8);
    // Room for the page, the checkpoints and all but one of the 24 files.
    await database.admin.execute(
      sql`UPDATE malm.analyses SET operations=${10_000 - 32} WHERE id=${analysis.id}`,
    );
    reset();
    await expect(analysis.stage(watched())).rejects.toThrow(
      'Analysis transfer allowance exhausted. Preserve its acknowledged evidence.',
    );
    expect(seen.files).toBe(0);
  });

  /** One controller's analyst output: 20 files every controller writes alike and 20 of its own. */
  const output = async (row: Awaited<ReturnType<Awaited<ReturnType<typeof claimed>>['read']>>) => {
    const controllerId = row.controller_id ?? '';
    const directory = join(root, 'output', controllerId);
    await mkdir(directory, { recursive: true });
    const files = await Promise.all(
      Array.from({ length: 40 }, async (_, index) => {
        const path = `file-${String(index)}`;
        const body = Buffer.from(`${index < 20 ? 'same' : controllerId} ${path}`);
        await writeFile(join(directory, path), body);
        return { path, bytes: body.length, sha256: sha256(body) };
      }),
    );
    const manifest = analysisCheckpointSchema.parse({
      protocol: 'evaluation_analysis_v1',
      org_id: row.org_id,
      evaluation_id: row.evaluation_id,
      execution_id: row.execution_id,
      analysis_id: row.id,
      source_request_id: row.request_id,
      source_sha256: 'a'.repeat(64),
      input_sha256: 'd'.repeat(64),
      settings_sha256: 'c'.repeat(64),
      status: 'completed',
      files,
    });
    const scope = analysisControllerScope(row, controllerId);
    const prefix = analysisPrefix(row, row.id);
    const publish = (store: ObjectStore) =>
      publishAnalysisOutput({
        store,
        bucket,
        prefix,
        output: { directory, manifest },
        grant: (bytes, operations) =>
          grantAnalysisTransfer(controller, scope, { bytes, operations, publication: true }),
        signal,
      });
    const commit = (reference: Awaited<ReturnType<typeof publish>>) =>
      finishAnalysis(controller, scope, { status: 'completed', output: reference });
    return { files, prefix, publish, commit };
  };
  /** The real store, calling `during` once, after the first file is sealed. */
  const interrupted = (during: () => Promise<unknown>): ObjectStore => {
    let done = false;
    return {
      ...s3.store,
      seal: async (...input) => {
        const sealed = await s3.store.seal(...input);
        if (!done) {
          done = true;
          await during();
        }
        return sealed;
      },
    };
  };
  const frozen = async () => {
    const analysis = await claimed(2);
    await database.admin.execute(
      sql`UPDATE malm.analyses SET input_sha256=${'d'.repeat(64)} WHERE id=${analysis.id}`,
    );
    return analysis;
  };

  test('saves the analyst output in two transactions, none open while a file moves', async () => {
    const analysis = await frozen();
    const { publish, commit } = await output(await analysis.read());
    let openDuringTransfer = 0;
    reset();
    const reference = await publish({
      ...s3.store,
      writeStaging: (...input) => {
        openDuringTransfer = Math.max(openDuringTransfer, seen.open);
        return s3.store.writeStaging(...input);
      },
    });
    expect({ transactions: seen.transactions, openDuringTransfer }).toStrictEqual({
      transactions: 2,
      openDuringTransfer: 0,
    });
    expect(await analysis.charged()).toMatchObject({ operations: 40 * 5 + 2 });
    await commit(reference);
    expect(await analysis.read()).toMatchObject({ status: 'completed', output: reference });
  });

  test('a controller that lost the analysis while saving changes nothing of the new owner', async () => {
    const analysis = await frozen();
    const old = await output(await analysis.read());
    const taken: { owner?: typeof old; reference?: Awaited<ReturnType<typeof old.publish>> } = {};
    await expect(
      old.publish(
        interrupted(async () => {
          await database.admin.execute(
            sql`UPDATE malm.analyses SET controller_id=${randomUUID()} WHERE id=${analysis.id}`,
          );
          taken.owner = await output(await analysis.read());
          taken.reference = await taken.owner.publish(s3.store);
        }),
      ),
    ).rejects.toMatchObject({ code: 'ANALYSIS_OWNER_LOST' });
    const { owner, reference } = taken;
    expect.assert(owner && reference);
    await expect(old.commit(reference)).rejects.toMatchObject({ code: 'ANALYSIS_OWNER_LOST' });

    // Every file the new owner saved still has its bytes, and only its manifest exists.
    await s3.store.verify({ bucket, ...reference });
    for (const { bytes, sha256: hash } of owner.files) {
      await s3.store.verify({
        bucket,
        key: `${owner.prefix}/objects/${hash}`,
        bytes,
        sha256: hash,
      });
    }
    expect(s3.keys().filter((key) => key.startsWith(`${owner.prefix}/manifests/`))).toStrictEqual([
      reference.key,
    ]);
    await owner.commit(reference);
    expect(await analysis.read()).toMatchObject({ status: 'completed', output: reference });
  });

  test('an analysis cancelled while its output is saved cannot complete', async () => {
    const analysis = await frozen();
    const { publish, commit } = await output(await analysis.read());
    const reference = await publish(
      interrupted(() =>
        database.admin.execute(
          sql`UPDATE malm.analyses SET cancel_requested_at=now() WHERE id=${analysis.id}`,
        ),
      ),
    );
    await expect(commit(reference)).rejects.toMatchObject({ code: 'ANALYSIS_OUTPUT_UNAVAILABLE' });
    expect(await analysis.read()).toMatchObject({ status: 'preparing', output: null });
  });
});
