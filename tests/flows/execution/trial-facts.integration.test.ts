import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { canonicalJson, sha256, toJsonValue } from '@malm/contracts';
import { controllerTrialCheckpointSchema, trialSelectionSchema } from '@malm/eval-contracts';
import { trialCaptureStateSchema } from '../../../apps/api/src/evals/executions/controller/capture/trial-capture.schema.ts';
import { readTrialFacts } from '../../../apps/api/src/evals/executions/controller/capture/facts.ts';
import { applyTrialCapture } from '../../../apps/api/src/evals/executions/controller/capture/plans-apply.ts';
import {
  trialCaptureKey,
  trialCapturePrefix,
} from '../../../apps/api/src/evals/executions/controller/capture/verify.ts';
import { dbUrl, openDisposablePostgres } from '../../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../../support/object-storage.fixture.ts';
import { createFinishedExecution } from '../../support/finished-run.fixture.ts';

const bucket = 'trial-facts';
const signal = new AbortController().signal;

const claude = (model: string) => ({
  schema_version: 'ATIF-v1.7',
  agent: { name: 'claude-code', model_name: model },
  steps: [
    { source: 'user' },
    {
      source: 'agent',
      model_name: model,
      tool_calls: [{}, {}],
      metrics: {
        prompt_tokens: 10_000,
        completion_tokens: 1000,
        cached_tokens: 6000,
        extra: {
          cache_creation_input_tokens: 3000,
          cache_creation: { ephemeral_1h_input_tokens: 1000 },
        },
      },
    },
    { source: 'agent', model_name: model },
  ],
  final_metrics: {
    total_prompt_tokens: 10_000,
    total_completion_tokens: 1000,
    total_cached_tokens: 6000,
  },
});

const recorded = {
  input_tokens: 1000,
  cached_tokens: 6000,
  cache_write_tokens: 3000,
  output_tokens: 1000,
  turns: 2,
  actions: 2,
  duration_ms: 90_000,
};

const noUsage = {
  input_tokens: null,
  cached_tokens: null,
  cache_write_tokens: null,
  output_tokens: null,
  cost_usd: null,
  price: null,
};

describe.skipIf(!dbUrl)('trial facts are saved when the capture is applied', () => {
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let controller: Awaited<ReturnType<typeof database.connect>>;
  let s3: Awaited<ReturnType<typeof startFakeS3>>;

  beforeAll(async () => {
    database = await openDisposablePostgres('trial-facts');
    controller = await database.connect('malm_controller');
    s3 = await startFakeS3(bucket);
  }, 60_000);
  afterAll(async () => {
    await s3.close();
    await database.close();
  });

  /** A live attempt with a verified capture holding this trajectory, or none. */
  const capture = async (trajectory: object | string | null) => {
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
      sql`SELECT a.capture,a.controller_id,e.selection->'trials'->0 AS trial FROM malm.attempts a
        JOIN malm.executions e ON e.id=a.execution_id
        WHERE a.execution_id=${run.executionId}::uuid AND a.trial_id=${trialId}`,
    );
    const state = trialCaptureStateSchema.parse(stored.rows[0]?.['capture']);
    const trial = trialSelectionSchema.strip().parse(stored.rows[0]?.['trial']);
    const record = `trials/${trialId}/attempts/1/trial.json`;
    const recovery = `trials/${trialId}/attempts/1/recovery.json`;
    const snapshot = `reviews/${trialId}/evidence`;
    const body = typeof trajectory === 'string' ? trajectory : JSON.stringify(trajectory);
    const files: Record<string, string> = {
      'execution.json': '{}',
      [recovery]: '[]',
      [record]: JSON.stringify({
        ...trial,
        execution_id: run.executionId,
        attempt: 1,
        status: 'completed',
        started_at: '2026-11-01T00:00:00.000Z',
        finished_at: '2026-11-01T00:01:30.000Z',
      }),
      ...(trajectory
        ? {
            [`${snapshot}/manifest.json`]: JSON.stringify({
              version: 2,
              execution_id: run.executionId,
              trial_id: trialId,
              limitations: [],
              sources: [
                {
                  source_id: 'source-1.json',
                  original: { path: 'harbor/steps/task/agent/trajectory.json' },
                  role: 'trajectory',
                  status: 'available',
                  path: 'source-1.json',
                  format: 'json',
                  bytes: body.length,
                  sha256: sha256(Buffer.from(body)),
                  original_sha256: sha256(Buffer.from(body)),
                  redacted: false,
                },
              ],
            }),
            [`${snapshot}/source-1.json`]: body,
          }
        : {}),
    };
    const manifest = controllerTrialCheckpointSchema.parse({
      ...state.manifest,
      attempts: [
        {
          trial_id: trialId,
          attempt: 1,
          status: 'completed',
          record,
          grade: null,
          recovery: { status: 'complete', envelope: recovery, missing: [] },
        },
      ],
      files: Object.entries(files).map(([path, text]) => ({
        path,
        bytes: Buffer.byteLength(text),
        sha256: sha256(Buffer.from(text)),
      })),
    });
    for (const text of Object.values(files)) {
      const bytes = Buffer.from(text);
      const file = { bytes: bytes.length, sha256: sha256(bytes) };
      const key = `${trialCapturePrefix(manifest)}/objects/${file.sha256}`;
      await s3.store.writeStaging(
        { bucket, key: `${trialCapturePrefix(manifest)}/staging/${file.sha256}`, ...file },
        Readable.from([bytes]),
      );
      await s3.store.seal(
        { bucket, key, ...file },
        `${trialCapturePrefix(manifest)}/staging/${file.sha256}`,
      );
    }
    const sealed = canonicalJson(toJsonValue(manifest));
    const verified = {
      key: trialCaptureKey(manifest, sealed.hash),
      bytes: sealed.bytes.length,
      sha256: sealed.hash,
    };
    await database.admin.execute(sql`UPDATE malm.attempts SET released_at=NULL,status='running',
      retention_state='held',checkpoint=NULL,facts=NULL,
      capture=${JSON.stringify({
        protocol: 'trial_capture_state_v1',
        state: 'verified',
        reserved_bytes: 0,
        reserved_operations: 0,
        manifest,
        sha256: sealed.hash,
        completed: [],
        active: null,
        verified,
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
    const apply = async () => {
      const facts = await readTrialFacts({ store: s3.store, bucket, manifest, signal });
      await applyTrialCapture(controller, scope, { hash: sealed.hash, facts });
      const saved = await database.admin.execute(
        sql`SELECT facts FROM malm.attempts WHERE execution_id=${run.executionId}::uuid AND trial_id=${trialId}`,
      );
      return saved.rows[0]?.['facts'];
    };
    return { apply };
  };

  test('tokens, turns, actions, duration, cost and the price used, once', async () => {
    const { apply } = await capture(claude('claude-sonnet-5-5-20260101'));
    const saved = {
      ...recorded,
      // 1000*2 + 6000*0.1 + 2000*2.5 + 1000*4 + 1000*10, per million.
      cost_usd: 0.0216,
      price: [
        {
          model: 'anthropic/claude-sonnet-5-5',
          input_usd_per_mtok: 2,
          cached_input_usd_per_mtok: 0.1,
          cache_write_usd_per_mtok: 2.5,
          cache_write_1h_usd_per_mtok: 4,
          output_usd_per_mtok: 10,
          long_context: null,
          source_url: 'https://platform.claude.com/docs/en/about-claude/pricing',
          checked_on: '2026-12-23',
        },
      ],
    };
    expect(await apply()).toStrictEqual(saved);
    // A retried apply keeps the saved row, price included.
    await database.admin.execute(
      sql`UPDATE malm.attempts SET facts=jsonb_set(facts,'{cost_usd}','1') WHERE facts IS NOT NULL`,
    );
    expect(await apply()).toStrictEqual({ ...saved, cost_usd: 1 });
  });

  test('an unknown model has tokens but no cost', async () => {
    const { apply } = await capture(claude('claude-next'));

    expect(await apply()).toStrictEqual({ ...recorded, cost_usd: null, price: null });
  });

  test('a missing token report is unknown, not zero', async () => {
    const { apply } = await capture({
      schema_version: 'ATIF-v1.7',
      agent: { name: 'opencode', model_name: 'opencode-go/glm-5' },
      steps: [{ source: 'agent', tool_calls: [{}] }],
    });

    expect(await apply()).toStrictEqual({ ...noUsage, turns: 1, actions: 1, duration_ms: 90_000 });
  });

  test('a trajectory over the 2 MiB metadata limit is still read', async () => {
    const { apply } = await capture({
      ...claude('claude-sonnet-5-5'),
      notes: 'x'.repeat(3 * 1024 ** 2),
    });

    expect(await apply()).toMatchObject({ ...recorded, cost_usd: 0.0216 });
  });

  test('a corrupt trajectory is unknown and the capture still applies', async () => {
    const { apply } = await capture('{"steps":[');

    expect(await apply()).toStrictEqual({
      ...noUsage,
      turns: null,
      actions: null,
      duration_ms: 90_000,
    });
  });

  test('a trial with no retained trajectory keeps only its duration', async () => {
    const { apply } = await capture(null);

    expect(await apply()).toStrictEqual({
      ...noUsage,
      turns: null,
      actions: null,
      duration_ms: 90_000,
    });
  });
});
