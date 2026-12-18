import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
  controllerExecutionCheckpointSchema,
  controllerExecutionResultHeadSchema,
  evaluationResultsArtifactSchema,
} from '@malm/eval-contracts';
import { dbUrl, openDisposablePostgres } from './disposable-postgres.fixture.ts';
import { startFakeS3 } from './object-storage.fixture.ts';
import { createFinishedExecution } from './finished-run.fixture.ts';

const bucket = 'finished-run';
describe.skipIf(!dbUrl)('finished run fixture on disposable PostgreSQL', () => {
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let s3: Awaited<ReturnType<typeof startFakeS3>>;

  beforeAll(async () => {
    database = await openDisposablePostgres('finished-run');
    s3 = await startFakeS3(bucket);
  }, 60000);
  afterAll(async () => {
    await s3.close();
    await database.close();
  });

  test('the real report step leaves a finished run with its manifest, results and traces', async () => {
    const run = await createFinishedExecution({
      admin: database.admin,
      controller: await database.connect('malm_controller'),
      store: s3.store,
      bucket,
      orgId: randomUUID(),
    });

    const { rows } = await database.admin.execute(
      sql`SELECT result_head FROM malm.execution_states WHERE execution_id=${run.executionId}::uuid`,
    );
    const head = controllerExecutionResultHeadSchema.parse(rows[0]?.['result_head']);
    expect(head.checkpoint).toStrictEqual(run.manifest);

    const manifest = await s3.store.readJson(
      { bucket, key: head.checkpoint.key },
      controllerExecutionCheckpointSchema,
    );
    expect(manifest.files.map((file) => file.path)).toStrictEqual([
      'report.html',
      'results.json',
      ...run.trialIds.map((id) => `traces/${id}.json`),
    ]);
    const [, results] = manifest.files;
    expect.assert(results);
    const stored = await s3.store.readJson(
      { bucket, key: `${run.prefix}/objects/${results.sha256}` },
      evaluationResultsArtifactSchema,
    );
    expect(stored.execution.execution_id).toBe(run.executionId);
  });
});
