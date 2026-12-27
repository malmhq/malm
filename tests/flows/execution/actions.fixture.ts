import { afterAll, beforeAll, expect, vi } from 'vitest';
import { Readable } from 'node:stream';
import { sql } from 'drizzle-orm';
import { apiErrorResponseSchema, canonicalJson, sha256, toJsonValue } from '@malm/contracts';
import {
  controllerActionClaimSchema,
  controllerExecutionCheckpointSchema,
  executionResourcesSchema,
  hostedEvalConfigSchema,
  sealTrialSelection,
  trialSelectionBatch,
  type EvalConfig,
} from '@malm/eval-contracts';
import { createObjectStore } from '@malm/object-storage';
import { openDatabase, type Database } from '../../../apps/api/src/database/connection.ts';
import { migrate } from '../../../apps/api/src/database/migrate.ts';
import { buildServers } from '../../../apps/api/src/server.ts';
import { executionRowSchema } from '../../../apps/api/src/evals/executions/records.schema.ts';
import { executionRowProjection } from '../../../apps/api/src/evals/executions/records.ts';
import { executionResourcesFor } from '../../../apps/api/src/evals/executions/admission.ts';
import { controllerReportKey } from '../../../apps/api/src/evals/executions/controller/actions/report.ts';
import {
  candidate,
  config as baseConfig,
} from '../../../apps/evals/src/execution/rerun.fixture.ts';
import { enrollOrganization } from '../../support/organizations.fixture.ts';
import { unusedBuiltIn } from '../../../apps/api/src/auth/built-in/unused.fixture.ts';
import {
  createSuiteDatabase,
  ensureApiRole,
  type SuiteDatabase,
} from '../../support/disposable-postgres.fixture.ts';

export const id = (number: number) => `b4000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
export const org = id(1),
  other = id(2),
  evaluation = id(3),
  controller = id(4);
const bucket = 'actions-evidence';
export const apiKey = 'malm_actions-key',
  otherKey = 'malm_actions-other-key';
const config: EvalConfig = hostedEvalConfigSchema.parse({
  ...baseConfig,
  evaluation_id: evaluation,
  agents: {
    trials: [
      {
        harness: 'opencode',
        model: 'deepseek/deepseek-flash',
        auth: { kind: 'api-key', key_env: 'MODEL_KEY' },
      },
    ],
  },
  env: { MODEL_KEY: { kind: 'env', from_env: 'MODEL_KEY' } },
  scenarios: baseConfig.scenarios.slice(0, 1),
  settings: { repetitions: 1, concurrency: 1 },
});
export { config };
const selection = sealTrialSelection(config);
export const manifest = {
  key: 'inputs/manifest',
  sha256: 'a'.repeat(64),
  bytes: 100,
  revision: 1,
};
const resources = executionResourcesSchema.parse(executionResourcesFor(config, selection.count));
const createdAt = new Date('2026-11-01T00:00:00.000Z');
const attemptCheckpoint = {
  key: 'captures/manifest.json',
  sha256: 'b'.repeat(64),
  bytes: 10,
};
const trialRows = (
  execution: string,
  executionConfig: EvalConfig,
  executionSelection: ReturnType<typeof sealTrialSelection>,
) =>
  trialSelectionBatch(execution, executionConfig, {
    manifest: executionSelection,
    offset: 0,
    limit: 64,
  }).map(({ trial_id, scenario_id, coding_agent_index, repetition, attempt }) => ({
    trial_id,
    scenario_id,
    coding_agent_index,
    repetition,
    attempt,
  }));
const firstTrial = trialRows(id(20), config, selection)[0];
if (!firstTrial) {
  throw new Error('The fixture selection must include one trial.');
}
export const trial = firstTrial;
export const executeWork = (
  evaluationId: string,
  request: string,
  state: 'queued' | 'started' | 'finished' | 'cancelled',
) => ({
  action: 'execute' as const,
  action_revision: 1,
  request_id: request,
  request_hash: canonicalJson(toJsonValue({ evaluation_id: evaluationId, request_id: request }))
    .hash,
  state,
  requested_by: { kind: 'api-key', id: 'key_test' },
  requested_at: createdAt.toISOString(),
});

export interface ExecutionSeed {
  execution: string;
  request: string;
  status: 'queued' | 'preparing' | 'running' | 'completed' | 'cancelled' | 'unknown';
  materialized?: boolean;
  report?: boolean;
  state?: 'queued' | 'started' | 'finished';
  selectionManifest?: boolean;
  queuedAttempt?: boolean;
  orgId?: string;
  evaluationId?: string;
  preparation?: boolean;
}

const reportFor = (execution: string, request: string) => {
  const scope = controllerActionClaimSchema.parse({
    org_id: org,
    evaluation_id: evaluation,
    execution_id: execution,
    request_id: request,
    controller_id: controller,
    action_revision: 1,
  });
  const html = Buffer.from('<!doctype html><p>Saved report.</p>');
  const checkpoint = controllerExecutionCheckpointSchema.parse({
    protocol: 'controller_execution_checkpoint_v1',
    ...scope,
    sequence: 1,
    status: 'completed',
    config_sha256: canonicalJson(toJsonValue(config)).hash,
    input_sha256: manifest.sha256,
    preparation_sha256: null,
    selection_sha256: selection.sha256,
    progress: {
      total: selection.count,
      queued: 0,
      preparing: 0,
      running: 0,
      finalizing: 0,
      stopping: 0,
      completed: selection.count,
      failed: 0,
      cancelled: 0,
      unknown: 0,
      retained: 0,
    },
    result_pages: null,
    result_entries: 0,
    redaction_checked: true,
    inline_report_html: html.toString('utf8'),
    files: [{ path: 'report.html', bytes: html.length, sha256: sha256(html) }],
  });
  const canonical = canonicalJson(toJsonValue(checkpoint));
  const ref = {
    key: controllerReportKey(scope, canonical.hash, 'manifest'),
    sha256: canonical.hash,
    bytes: canonical.bytes.length,
  };
  return {
    bytes: canonical.bytes,
    ref,
    head: {
      ...scope,
      protocol: 'controller_execution_results_v1',
      manifest_sha256: ref.sha256,
      checkpoint: ref,
      status: 'completed',
    },
    action: {
      protocol: 'controller_execution_action_v1',
      scope,
      phase: 'report',
      state: 'finished',
      artifact_sha256: 'c'.repeat(64),
      report: {
        before_ordinal: 0,
        head: ref,
        final_checkpoint: ref,
        entries: selection.count,
        bytes: 0,
        operations: 0,
        inflight: null,
      },
      resources,
    },
  };
};
type Report = ReturnType<typeof reportFor>;

interface ExecutionPlan {
  seed: ExecutionSeed;
  orgId: string;
  evaluationId: string;
  executionConfig: EvalConfig;
  executionSelection: ReturnType<typeof sealTrialSelection>;
  selectionManifest: boolean;
  materialized: boolean;
  workRequest: ReturnType<typeof executeWork>;
  report: Report | undefined;
}

const configFor = (evaluationId: string) =>
  evaluationId === evaluation
    ? config
    : hostedEvalConfigSchema.parse({ ...config, evaluation_id: evaluationId });

const defaultWorkState = (status: ExecutionSeed['status']) =>
  status === 'queued' ? 'queued' : 'started';

const isMaterialized = (seed: ExecutionSeed, selectionManifest: boolean) =>
  selectionManifest && (seed.materialized ?? true);

const planExecution = (seed: ExecutionSeed): ExecutionPlan => {
  const evaluationId = seed.evaluationId ?? evaluation;
  const executionConfig = configFor(evaluationId);
  const selectionManifest = seed.selectionManifest ?? true;
  return {
    seed,
    orgId: seed.orgId ?? org,
    evaluationId,
    executionConfig,
    executionSelection:
      evaluationId === evaluation ? selection : sealTrialSelection(executionConfig),
    selectionManifest,
    materialized: isMaterialized(seed, selectionManifest),
    workRequest: executeWork(
      evaluationId,
      seed.request,
      seed.state ?? defaultWorkState(seed.status),
    ),
    report: seed.report ? reportFor(seed.execution, seed.request) : undefined,
  };
};

const insertExecutionRow = async (admin: Database, plan: ExecutionPlan) => {
  const { seed, orgId, evaluationId, executionConfig, executionSelection } = plan;
  const executionTrials = trialRows(seed.execution, executionConfig, executionSelection);
  await admin.execute(sql`INSERT INTO malm.executions
      (id,org_id,evaluation_id,config,inputs,selection,status,current_request_id,materialized_count,
       is_materialized,created_by_kind,created_by_id,created_at,updated_at)
      VALUES (${seed.execution}::uuid,${orgId}::uuid,${evaluationId}::uuid,
        ${JSON.stringify(executionConfig)}::jsonb,${JSON.stringify(manifest)}::jsonb,
        ${JSON.stringify({ manifest: plan.selectionManifest ? toJsonValue(executionSelection) : null, trials: executionTrials })}::jsonb,
        ${seed.status},${seed.request}::uuid,${plan.materialized ? executionSelection.count : 0},
        ${plan.selectionManifest ? plan.materialized : true},'api-key','key_test',${createdAt.toISOString()},${createdAt.toISOString()})`);
};

const insertRequestAndState = async (admin: Database, plan: ExecutionPlan) => {
  const { seed, orgId, report } = plan;
  await admin.execute(sql`INSERT INTO malm.execution_requests
      (id,execution_id,org_id,kind,request,resources,request_sha256,created_at)
      VALUES (${seed.request}::uuid,${seed.execution}::uuid,${orgId}::uuid,'submit',
        ${JSON.stringify(plan.workRequest)}::jsonb,${JSON.stringify(resources)}::jsonb,${plan.workRequest.request_hash},
        ${createdAt.toISOString()})`);
  await admin.execute(sql`INSERT INTO malm.execution_states
      (execution_id,org_id,preparation,action,result_head,checkpoint)
      VALUES (${seed.execution}::uuid,${orgId}::uuid,
        ${seed.preparation ? JSON.stringify(toJsonValue(candidate)) : null}::jsonb,
        ${report ? JSON.stringify(report.action) : null}::jsonb,
        ${report ? JSON.stringify(report.head) : null}::jsonb,
        ${report ? JSON.stringify(report.ref) : null}::jsonb)`);
};

const insertAttempts = async (admin: Database, plan: ExecutionPlan) => {
  const { seed, orgId } = plan;
  const requestHash = plan.workRequest.request_hash;
  if (seed.queuedAttempt) {
    await admin.execute(sql`INSERT INTO malm.attempts
        (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,
         repetition,status)
        VALUES (${orgId}::uuid,${seed.execution}::uuid,${trial.trial_id},1,${seed.request}::uuid,
          ${requestHash},0,0,1,'queued')`);
  }
  if (plan.report) {
    await admin.execute(sql`INSERT INTO malm.attempts
        (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,
         repetition,status,controller_id,retention_state,
         checkpoint,capture,released_at)
        VALUES (${org}::uuid,${seed.execution}::uuid,${trial.trial_id},1,${seed.request}::uuid,
          ${requestHash},0,0,1,'completed',${controller},'released',
          ${JSON.stringify(attemptCheckpoint)}::jsonb,
          ${JSON.stringify({
            protocol: 'trial_capture_state_v1',
            state: 'applied',
            verified: attemptCheckpoint,
            manifest: { redaction_checked: true },
            release_receipt_pending: false,
          })}::jsonb,${new Date().toISOString()})`);
  }
};

const roleUrl = (url: string, role: string) => {
  const connection = new URL(url);
  connection.username = role;
  connection.password = 'actions-integration-test';
  return connection.toString();
};

type Servers = Awaited<ReturnType<typeof buildServers>>;
export type InjectResponse = Awaited<ReturnType<Servers['publicApi']['inject']>>;

interface SuiteState {
  admin?: Database;
  api?: Database;
  controllerDb?: Database;
  policyUrl?: string;
  store?: ReturnType<typeof createObjectStore>;
  servers?: Servers;
  suiteDatabase?: SuiteDatabase;
}

const verifyFixtureKey = (secret: string) => {
  const principals = new Map([
    [apiKey, { actor: { kind: 'api-key' as const, id: 'key_test' }, org_id: org }],
    [otherKey, { actor: { kind: 'api-key' as const, id: 'key_other' }, org_id: other }],
  ]);
  const principal = principals.get(secret);
  if (!principal) {
    return Promise.reject(new Error('Unknown fixture key.'));
  }
  return Promise.resolve(principal);
};

export const webAppOrigin = 'https://app.example.test';
export const sessionCookie = 'session=fixture-user';
/** Stands in for Better Auth: the cookie names a user who belongs to `org` only. */
const fixtureWebApp = {
  origin: webAppOrigin,
  apiOrigin: 'http://127.0.0.1:3100',
  verifySession: (headers: Headers, orgId: string | undefined) =>
    headers.get('cookie') === sessionCookie && orgId === org
      ? Promise.resolve({
          actor: { kind: 'user' as const, id: 'user_test' },
          org_id: orgId,
          oauth_role: 'org:admin',
          member_role: 'owner',
        })
      : Promise.reject(new Error('Unknown fixture session.')),
};

// A dedicated disposable database per test file. The suite migrates it and refuses an
// existing `malm` schema. Call this inside the `describe` block of the test file.
export const useActionsSuite = (options: { webApp?: boolean } = {}) => {
  const state: SuiteState = {};
  const connections: Database[] = [];
  const objects = new Map<string, Uint8Array>();
  const ready = <T>(value: T | undefined): T => {
    expect.assert(value);
    return value;
  };

  beforeAll(async () => {
    const suiteDatabase = await createSuiteDatabase('actions');
    state.suiteDatabase = suiteDatabase;
    const url = suiteDatabase.url;
    const admin = openDatabase(url);
    state.admin = admin;
    connections.push(admin);
    expect((await admin.execute(sql`SELECT to_regnamespace('malm') AS schema`)).rows).toStrictEqual(
      [{ schema: null }],
    );
    await ensureApiRole(admin);
    await migrate(url);
    // Run again to cover the replay path: applied checksums must match and be skipped.
    await migrate(url);
    await admin.execute(sql`ALTER ROLE malm_api LOGIN PASSWORD 'actions-integration-test'`);
    const api = openDatabase(roleUrl(url, 'malm_api'));
    state.api = api;
    connections.push(api);
    // The suspension operator and the trial controller connect as their own roles.
    for (const role of ['malm_controller', 'malm_operator']) {
      await admin.execute(
        sql`ALTER ROLE ${sql.identifier(role)} LOGIN PASSWORD 'actions-integration-test'`,
      );
    }
    state.controllerDb = openDatabase(roleUrl(url, 'malm_controller'));
    connections.push(state.controllerDb);
    state.policyUrl = roleUrl(url, 'malm_operator');
    await enrollOrganization(admin, org);
    await enrollOrganization(admin, other);
    await admin.execute(
      sql`INSERT INTO malm.evaluations(id,org_id,config,inputs,created_by_kind,created_by_id)
      VALUES (${evaluation}::uuid,${org}::uuid,${JSON.stringify(config)}::jsonb,
        ${JSON.stringify(manifest)}::jsonb,'api-key','key_test')`,
    );

    const store = createObjectStore({
      endpoint: 'http://127.0.0.1:9',
      region: 'test',
      accessKeyId: 'fixture',
      secretAccessKey: 'fixture-only',
    });
    state.store = store;
    vi.spyOn(store, 'readVerified').mockImplementation(({ key }) => {
      const body = objects.get(key);
      if (!body) {
        return Promise.reject(new Error(`Unexpected object ${key}.`));
      }
      return Promise.resolve(Readable.from([Buffer.from(body)]));
    });
    state.servers = await buildServers({
      ...unusedBuiltIn,
      pool: api,
      storage: { store, bucket },
      verifyBuiltInApiKey: verifyFixtureKey,
      ...(options.webApp ? { webApp: fixtureWebApp } : {}),
    });
  });
  afterAll(async () => {
    if (state.servers) {
      await Promise.all([state.servers.publicApi.close(), state.servers.privateApi.close()]);
      await state.servers.telemetry.shutdown();
    }
    state.store?.close();
    await Promise.all(connections.map((connection) => connection.$client.end()));
    await state.suiteDatabase?.drop();
  });

  const post = (path: string, payload: object, key = apiKey): Promise<InjectResponse> =>
    ready(state.servers).publicApi.inject({
      method: 'POST',
      url: path,
      headers: { authorization: `Bearer ${key}` },
      payload,
    });
  const get = (path: string, key = apiKey): Promise<InjectResponse> =>
    ready(state.servers).publicApi.inject({
      method: 'GET',
      url: path,
      headers: { authorization: `Bearer ${key}` },
    });

  return {
    get admin() {
      return ready(state.admin);
    },
    get api() {
      return ready(state.api);
    },
    get controllerDb() {
      return ready(state.controllerDb);
    },
    get policyUrl() {
      return ready(state.policyUrl);
    },
    post,
    get,
    listen: () => ready(state.servers).publicApi.listen({ host: '127.0.0.1', port: 0 }),
    get store() {
      return ready(state.store);
    },
    inject: (request: {
      method: 'GET' | 'POST';
      url: string;
      headers: Record<string, string>;
      payload?: object;
    }): Promise<InjectResponse> => ready(state.servers).publicApi.inject(request),
    insertExecution: async (seed: ExecutionSeed) => {
      const admin = ready(state.admin);
      const plan = planExecution(seed);
      if (plan.report) {
        objects.set(plan.report.ref.key, plan.report.bytes);
      }
      await insertExecutionRow(admin, plan);
      await insertRequestAndState(admin, plan);
      await insertAttempts(admin, plan);
      return plan.report;
    },
    stored: async (execution: string) => {
      const [row] = (
        await ready(state.admin).execute(
          sql`SELECT ${executionRowProjection} FROM malm.executions e JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id WHERE e.id=${execution}::uuid`,
        )
      ).rows;
      expect.assert(row);
      return executionRowSchema.parse(row);
    },
    storedCancel: async (execution: string) => {
      const [row] = (
        await ready(state.admin).execute(
          sql`SELECT e.cancel_requested_at,e.cancel_requested_by_kind,e.cancel_requested_by_id FROM malm.executions e WHERE e.id=${execution}::uuid`,
        )
      ).rows;
      expect.assert(row);
      const requestedAt = row['cancel_requested_at'];
      return {
        ...row,
        cancel_requested_at:
          requestedAt instanceof Date
            ? requestedAt
            : typeof requestedAt === 'string'
              ? new Date(requestedAt)
              : null,
      };
    },
    expectError: (
      response: InjectResponse,
      expected: { status: number; code: string; message: string; hint: string },
    ) => {
      expect(response.statusCode, response.body).toBe(expected.status);
      const body = apiErrorResponseSchema.parse(response.json());
      expect(body).toStrictEqual({
        error: {
          code: expected.code,
          message: expected.message,
          retryable: false,
          request_id: body.error.request_id,
          hint: expected.hint,
        },
      });
    },
  };
};
