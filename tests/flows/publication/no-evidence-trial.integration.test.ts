import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { sha256 } from '@malm/contracts';
import {
  controllerExecutionCheckpointSchema,
  evaluationResultsArtifactSchema,
  evaluationTraceArtifactSchema,
} from '@malm/eval-contracts';
import type { stageCapturedFiles } from '../../../apps/api/src/evals/executions/controller/capture/transfers.ts';
import { stageControllerReportEvidence } from '../../../apps/api/src/evals/executions/controller/report/evidence.ts';
import { controllerLogger } from '../../../apps/api/src/observability/logger.ts';
import { toResultsResponse } from '../../../apps/api/src/evals/results/http/response.ts';
import { withChecks } from '../../../apps/api/src/evals/results/http/trial-checks.ts';
import { finishCopies } from '../../../apps/api/src/evals/publication/runtime/copy.ts';
import { dbUrl, openDisposablePostgres } from '../../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../../support/object-storage.fixture.ts';
import { createFinishedExecution } from '../../support/finished-run.fixture.ts';

// The real staging hands each file to the runtime's group, which only the controller may do.
vi.mock(
  '../../../apps/api/src/evals/executions/controller/capture/transfers.ts',
  async (original) => ({
    ...(await original<object>()),
    stageCapturedFiles: async ({
      store,
      bucket,
      transfer,
      directory,
      files,
    }: Parameters<typeof stageCapturedFiles>[0]) => {
      for (const file of files) {
        const target = join(directory, file.path);
        await mkdir(dirname(target), { recursive: true });
        const source = await store.readVerified({
          bucket,
          key: `${transfer.prefix}/objects/${file.sha256}`,
          ...file,
        });
        await writeFile(target, source);
      }
    },
  }),
);

const bucket = 'no-evidence-trial';

describe.skipIf(!dbUrl)('a run with a trial that has no evidence', () => {
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let s3: Awaited<ReturnType<typeof startFakeS3>>;

  beforeAll(async () => {
    database = await openDisposablePostgres('no-evidence');
    s3 = await startFakeS3(bucket);
  }, 60000);
  afterAll(async () => {
    await s3.close();
    await database.close();
  });

  const finish = async (
    seed: {
      neverStarted?: number;
      evidenceLost?: number;
      settings?: { repetitions: number };
      selected?: number[];
    } = { neverStarted: 1 },
    tamper?: (
      key: string,
      input: Parameters<typeof stageControllerReportEvidence>[0],
    ) => Promise<void>,
  ) => {
    const controller = await database.connect('malm_controller');
    const orgId = randomUUID();
    return createFinishedExecution({
      admin: database.admin,
      controller,
      store: s3.store,
      bucket,
      orgId,
      ...seed,
      stage: async ({ summary, directory }) => {
        const input = {
          pool: controller,
          store: s3.store,
          bucket,
          summary,
          directory,
          diskBytes: 128 * 1024 ** 2,
          signal: new AbortController().signal,
        };
        if (tamper) {
          const { rows } = await database.admin.execute(
            sql`SELECT checkpoint->>'key' AS key FROM malm.attempts
              WHERE execution_id=${summary.execution_id}::uuid AND checkpoint IS NOT NULL`,
          );
          await tamper(String(rows[0]?.['key']), input);
        }
        await mkdir(directory, { recursive: true });
        const staged = await stageControllerReportEvidence(input);
        expect(staged).toBe(true);
      },
    });
  };

  test('stores results with the finished trial intact and the other listed as never run', async () => {
    const run = await finish();
    const [ran, skippedId] = run.trialIds;
    const manifest = await s3.store.readJson(
      { bucket, key: run.manifest.key },
      controllerExecutionCheckpointSchema,
    );
    expect(manifest.files.map((file) => file.path)).toStrictEqual([
      'report.html',
      'results.json',
      `traces/${String(ran)}.json`,
    ]);
    const [, resultsFile, traceFile] = manifest.files;
    expect.assert(resultsFile && traceFile);
    const stored = await s3.store.readJson(
      { bucket, key: `${run.prefix}/objects/${resultsFile.sha256}` },
      evaluationResultsArtifactSchema,
    );
    await s3.store.readJson(
      { bucket, key: `${run.prefix}/objects/${traceFile.sha256}` },
      evaluationTraceArtifactSchema,
    );
    const [finished, skipped] = stored.execution.trials;
    expect(finished).toMatchObject({
      trial_id: ran,
      execution_status: 'completed',
      trace: { status: 'available', path: `traces/${String(ran)}.json` },
    });
    expect.assert(skipped);
    expect(skipped).toStrictEqual({
      trial_id: skippedId,
      attempt: 1,
      scenario_id: finished?.scenario_id,
      repetition: 1,
      execution_status: 'not_started',
      coding_agent: skipped.coding_agent,
      model: skipped.model,
      host: skipped.host,
      auth_method: skipped.auth_method,
      result: 'not_graded',
      grade_status: 'unavailable',
      judging: skipped.judging,
      trace: { status: 'unavailable' },
      findings: [],
      reviews: [],
      limitations: [],
      feedback: null,
    });
    expect(stored.execution.summary).toMatchObject({ total: 2, failed: 0 });

    const response = toResultsResponse(withChecks(stored, []), { facts: new Map() });
    expect(response.execution.trials[1]?.checks).toStrictEqual([]);
    expect(
      response.execution.cells.map(({ trials_passed, trials_total, status }) => ({
        trials_passed,
        trials_total,
        status,
      })),
    ).toStrictEqual([
      { trials_passed: 0, trials_total: 1, status: 'failed' },
      { trials_passed: 0, trials_total: 1, status: 'failed' },
    ]);

    const requestId = randomUUID();
    await database.admin.execute(
      sql`INSERT INTO malm.publications(org_id,execution_id,visibility,request_id,copy_state,requested_at)
        VALUES (${run.orgId}::uuid,${run.executionId}::uuid,'public',${requestId}::uuid,'pending',now())`,
    );
    await expect(
      finishCopies(
        {
          apiPool: await database.connect('malm_api'),
          store: s3.store,
          privateBucket: bucket,
          publicationBucket: bucket,
        },
        [
          {
            org_id: run.orgId,
            evaluation_id: run.evaluationId,
            execution_id: run.executionId,
            request_id: requestId,
          },
        ],
      ),
    ).resolves.toStrictEqual({ copied: 1, failed: 0 });
    const copy = await s3.store.readJson(
      {
        bucket,
        key: `orgs/${run.orgId}/executions/${run.executionId}/results.json`,
      },
      evaluationResultsArtifactSchema,
    );
    expect(copy).toStrictEqual(stored);
  });

  test('finishes a run that selected trials past the start of the matrix', async () => {
    // Two agents by two repetitions: each agent's second repetition, skipping both first ones.
    const run = await finish({
      settings: { repetitions: 2 },
      selected: [1, 3],
      neverStarted: 1,
    });
    const manifest = await s3.store.readJson(
      { bucket, key: run.manifest.key },
      controllerExecutionCheckpointSchema,
    );
    const [, resultsFile] = manifest.files;
    expect.assert(resultsFile);
    const stored = await s3.store.readJson(
      { bucket, key: `${run.prefix}/objects/${resultsFile.sha256}` },
      evaluationResultsArtifactSchema,
    );
    expect(
      stored.execution.trials.map(({ trial_id, repetition }) => ({ trial_id, repetition })),
    ).toStrictEqual(run.trialIds.map((trial_id) => ({ trial_id, repetition: 2 })));
  });

  test('lists a trial that started and lost its evidence with its own status', async () => {
    const run = await finish({ evidenceLost: 1 });
    const [ran, lost] = run.trialIds;
    const manifest = await s3.store.readJson(
      { bucket, key: run.manifest.key },
      controllerExecutionCheckpointSchema,
    );
    // The lost trial keeps the run unchecked, so publishing it stays refused.
    expect(manifest.redaction_checked).toBe(false);
    const [, resultsFile] = manifest.files;
    expect.assert(resultsFile);
    const stored = await s3.store.readJson(
      { bucket, key: `${run.prefix}/objects/${resultsFile.sha256}` },
      evaluationResultsArtifactSchema,
    );
    const [finished, skipped] = stored.execution.trials;
    expect(finished).toMatchObject({ trial_id: ran, execution_status: 'completed' });
    expect(skipped).toMatchObject({
      trial_id: lost,
      execution_status: 'failed',
      result: 'not_graded',
      grade_status: 'unavailable',
      trace: { status: 'unavailable' },
      findings: [],
      reviews: [],
      feedback: null,
    });
    expect(stored.execution.summary).toMatchObject({ total: 2, failed: 0 });
    const response = toResultsResponse(withChecks(stored, []), { facts: new Map() });
    expect(response.execution.trials[1]?.checks).toStrictEqual([]);
  });

  test('logs one warning with the reason when it skips the stored results', async () => {
    const warn = vi.spyOn(controllerLogger, 'warn');
    let execution_id = '';
    await finish({ neverStarted: 1 }, async (_key, input) => {
      execution_id = input.summary.execution_id;
      await expect(stageControllerReportEvidence({ ...input, diskBytes: 1 })).resolves.toBe(false);
    });
    expect(warn.mock.calls).toStrictEqual([
      [
        {
          event: 'controller_report_results_skipped',
          reason: 'evidence_over_disk_allowance',
          execution_id,
        },
      ],
    ]);
    warn.mockRestore();
  });

  test('still refuses a checkpoint whose bytes changed', async () => {
    await expect(
      finish({ neverStarted: 1 }, async (key) => {
        const body = Buffer.from('{"tampered":true}');
        await s3.store.replace(
          { bucket, key, bytes: body.length, sha256: sha256(body) },
          Readable.from([body]),
        );
      }),
    ).rejects.toThrow('object');
  });
});
