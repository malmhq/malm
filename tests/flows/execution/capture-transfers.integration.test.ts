import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { canonicalJson, ObjectStoreError, sha256, toJsonValue } from '@malm/contracts';
import { controllerTrialCheckpointSchema } from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import { captureControllerAttempt } from '../../../apps/api/src/evals/executions/controller/capture/main.ts';
import { collectControllerCapture } from '../../../apps/api/src/evals/executions/controller/capture/collect.ts';
import { trialCaptureStateSchema } from '../../../apps/api/src/evals/executions/controller/capture/trial-capture.schema.ts';
import { trialCapturePrefix } from '../../../apps/api/src/evals/executions/controller/capture/verify.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { controllerAttemptDirectory } from '../../../apps/api/src/evals/executions/controller/runtime.ts';
import { saveControllerFact } from '../../../apps/api/src/evals/executions/controller/state.ts';
import { dbUrl, openDisposablePostgres } from '../../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../../support/object-storage.fixture.ts';
import { createFinishedExecution } from '../../support/finished-run.fixture.ts';

const bucket = 'capture-transfers';

// The capture tree and the runtime's facts need the Linux host; the database and storage are real.
vi.mock('../../../apps/api/src/evals/executions/controller/capture/files.ts', () => ({
  openCaptureFile: (directory: string, path: string) =>
    open(join(directory, path), constants.O_RDONLY),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/capture/collect.ts', () => ({
  collectControllerCapture: vi.fn(),
}));
vi.mock(
  '../../../apps/api/src/evals/executions/controller/capture/outcome.ts',
  async (original) => ({
    ...(await original<object>()),
    readCaptureOutcome: vi.fn((_config: unknown, _pool: unknown, scope: unknown) =>
      Promise.resolve({ scope, result: { status: 'completed' } }),
    ),
  }),
);
vi.mock('../../../apps/api/src/evals/executions/controller/state.ts', async (original) => {
  const saved = new Map<string, unknown>();
  return {
    ...(await original<object>()),
    readControllerFact: vi.fn((path: string) => Promise.resolve(saved.get(path))),
    optionalControllerFact: vi.fn((path: string) => Promise.resolve(saved.get(path) ?? null)),
    saveControllerFact: vi.fn((path: string, value: unknown) => {
      saved.set(path, value);
      return Promise.resolve();
    }),
  };
});
// The retained records are not what is under test; every file is still hashed on its way in.
vi.mock('../../../apps/api/src/evals/execution-workers/evidence/native/files.ts', () => ({
  verifyNativeFiles: vi.fn((input: { manifest: { trial_id: string } }) =>
    Promise.resolve({
      outcomes: [
        {
          trial_id: input.manifest.trial_id,
          attempt: 1,
          grade_sha256: null,
          verdict: 'incomplete',
        },
      ],
    }),
  ),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/capture/facts.ts', () => ({
  readTrialFacts: vi.fn(),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/capture/plans-apply.ts', () => ({
  applyTrialCapture: vi.fn(),
}));

describe.skipIf(!dbUrl)('saving a capture moves its files in groups', () => {
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let controller: Awaited<ReturnType<typeof database.connect>>;
  let s3: Awaited<ReturnType<typeof startFakeS3>>;
  let directory: string;

  beforeAll(async () => {
    database = await openDisposablePostgres('capture-transfers');
    controller = await database.connect('malm_controller');
    s3 = await startFakeS3(bucket);
    directory = await mkdtemp(join(tmpdir(), 'malm-capture-transfers-'));
  }, 60_000);
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
    await s3.close();
    await database.close();
  });

  const count = 32;
  const latency = 200;

  /** A live attempt whose sealed manifest of `count` files is ready to upload. */
  const planned = async (bodies: string[]) => {
    const orgId = randomUUID();
    const run = await createFinishedExecution({
      admin: database.admin,
      controller,
      store: s3.store,
      bucket,
      orgId,
    });
    const trialId = run.trialIds[0] ?? '';
    const stored = await database.admin.execute(
      sql`SELECT capture,controller_id FROM malm.attempts
        WHERE execution_id=${run.executionId}::uuid AND trial_id=${trialId}`,
    );
    const state = trialCaptureStateSchema.parse(stored.rows[0]?.['capture']);
    const root = await mkdtemp(join(directory, 'trial-'));
    await mkdir(join(root, 'files'));
    const record = `trials/${trialId}/attempts/1/trial.json`;
    const paths = bodies.map((_, index) =>
      index < 2 ? (index ? record : 'execution.json') : `file-${String(index)}`,
    );
    const manifest = controllerTrialCheckpointSchema.parse({
      ...state.manifest,
      attempts: [{ trial_id: trialId, attempt: 1, status: 'completed', record, grade: null }],
      files: bodies.map((body, index) => ({
        path: paths[index],
        bytes: Buffer.byteLength(body),
        sha256: sha256(Buffer.from(body)),
      })),
    });
    await mkdir(dirname(join(root, 'files', record)), { recursive: true });
    for (const [index, body] of bodies.entries()) {
      await writeFile(join(root, 'files', paths[index] ?? ''), body);
    }
    const hash = canonicalJson(toJsonValue(manifest)).hash;
    await database.admin.execute(sql`UPDATE malm.attempts SET released_at=NULL,status='running',
      retention_state='held',checkpoint=NULL,facts=NULL,
      capture=${JSON.stringify({
        protocol: 'trial_capture_state_v1',
        state: 'uploading',
        reserved_bytes: 0,
        reserved_operations: 0,
        manifest,
        sha256: hash,
        completed: [],
        active: null,
        verified: null,
      })}::jsonb
      WHERE execution_id=${run.executionId}::uuid AND trial_id=${trialId}`);
    const scope = {
      org_id: orgId,
      execution_id: run.executionId,
      trial_id: trialId,
      attempt: 1,
      request_id: run.requestId,
      controller_id: String(stored.rows[0]?.['controller_id']),
    };
    const config = controllerConfig({
      CONTROLLER_ID: scope.controller_id,
      CONTROLLER_STATE_DIRECTORY: directory,
    });
    await saveControllerFact(
      join(controllerAttemptDirectory(config, scope), 'launch-intent.json'),
      { scope },
    );
    vi.mocked(collectControllerCapture).mockResolvedValue({
      protocol: 'controller_capture_v1',
      manifest,
      sha256: hash,
      directory: root,
    });
    const capture = (store: ObjectStore) =>
      captureControllerAttempt(
        { ...config, S3_BUCKET: bucket },
        { pool: controller, store, scope },
        new AbortController().signal,
      );
    const saved = async () => {
      const row = await database.admin.execute(
        sql`SELECT capture FROM malm.attempts WHERE execution_id=${run.executionId}::uuid AND trial_id=${trialId}`,
      );
      return trialCaptureStateSchema.parse(row.rows[0]?.['capture']);
    };
    return { manifest, root, capture, saved };
  };

  /** Storage that takes `latency` for every write, counting how many run at once. */
  const slow = () => {
    const seen = { running: 0, most: 0 };
    const timed = async <T>(work: () => Promise<T>) => {
      seen.most = Math.max(seen.most, ++seen.running);
      try {
        await delay(latency);
        return await work();
      } finally {
        seen.running--;
      }
    };
    const store: ObjectStore = {
      ...s3.store,
      writeStaging: (...input) => timed(() => s3.store.writeStaging(...input)),
      seal: (...input) => timed(() => s3.store.seal(...input)),
    };
    return { store, seen };
  };

  test('about a sixteenth of one-at-a-time, with every file checked and sealed', async () => {
    const { manifest, capture, saved } = await planned(
      Array.from({ length: count }, (_, index) => `capture file ${String(index)}`),
    );
    const { store, seen } = slow();
    const started = Date.now();
    await capture(store);

    // One at a time, each file waits for its upload and again for its seal.
    expect(Date.now() - started).toBeLessThan((count * 2 * latency) / 4);
    expect(seen.most).toBe(16);
    const state = await saved();
    expect(state.state).toBe('verified');
    expect(state.completed.map(({ index }) => index)).toStrictEqual(
      manifest.files.map((_, index) => index),
    );
    for (const file of manifest.files) {
      await s3.store.verify({
        bucket,
        key: `${trialCapturePrefix(manifest)}/objects/${file.sha256}`,
        bytes: file.bytes,
        sha256: file.sha256,
      });
    }
  });

  test('a file that changed after its manifest was sealed is never recorded', async () => {
    const { root, capture, saved } = await planned(['one', 'two', 'three']);
    await writeFile(join(root, 'files', 'file-2'), 'THREE');

    await expect(capture(s3.store)).rejects.toThrow(ObjectStoreError);
    const state = await saved();
    expect(state.state).toBe('uploading');
    expect(state.completed.map(({ index }) => index)).not.toContain(2);
  });
});
