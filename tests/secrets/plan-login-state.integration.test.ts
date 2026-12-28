import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import type { PlanAuth } from '@malm/eval-contracts';
import { applyTrialCapture } from '../../apps/api/src/evals/executions/controller/capture/plans-apply.ts';
import { trialCaptureStateSchema } from '../../apps/api/src/evals/executions/controller/capture/trial-capture.schema.ts';
import { secrets } from '../../apps/api/src/evals/database/tables/secrets.ts';
import { trialRecord } from '../../apps/evals/src/supervision/capture/collect.fixture.ts';
import { readTrialExecutionFailure } from '../../apps/evals/src/supervision/capture/trial-failure.ts';
import { dbUrl, runCli } from '../support/disposable-postgres.fixture.ts';
import { createFinishedExecution } from '../support/finished-run.fixture.ts';
import { startFakeS3 } from '../support/object-storage.fixture.ts';
import { savePlanLogin } from '../support/plan-login.fixture.ts';
import { fixture, headers, orgA, orgB, useSecretSuite } from './secret-suite.fixture.ts';

useSecretSuite();

const bucket = 'plan-login-state';
const chatgptLogin = JSON.stringify({
  auth_mode: 'chatgpt',
  tokens: { access_token: 'synthetic-access', account_id: 'synthetic-account', refresh_token: '' },
});
const refused =
  '2026-12-01T10:04:00.000000Z ERROR codex_login::auth::manager: Failed to refresh token status=400 Bad Request';
const facts = {
  input_tokens: null,
  cached_tokens: null,
  cache_write_tokens: null,
  output_tokens: null,
  turns: null,
  actions: null,
  duration_ms: null,
  cost_usd: null,
  price: null,
};

let s3: Awaited<ReturnType<typeof startFakeS3>>;
let home = '';
beforeAll(async () => {
  s3 = await startFakeS3(bucket);
  home = await mkdtemp(join(tmpdir(), 'malm-login-state-'));
});
afterAll(async () => {
  await s3.close();
  await rm(home, { recursive: true, force: true });
});

const provider = async () => {
  const response = await fixture().servers.publicApi.inject({
    method: 'GET',
    url: `/v1/orgs/${orgA}/ai-providers`,
    headers,
  });
  return response
    .json<{ items: { id: string; state: string; sign_in_required_since?: string }[] }>()
    .items.find((item) => item.id === 'openai');
};

const agents = {
  'claude-plan': { harness: 'claude', model: 'anthropic/model-a', host: 'anthropic' },
  'chatgpt-plan': { harness: 'codex', model: 'openai/model-a', host: 'openai' },
  'opencode-go-plan': { harness: 'opencode', model: 'deepseek/model-a', host: 'opencode-go' },
};

/** What the capture reports for a trial whose agent wrote this log, or that completed. */
const outcome = async (executionId: string, plan: PlanAuth, log: string | null) => {
  if (log === null) {
    return {};
  }
  // Harbor keeps the command and the output's ends in the exception; the log file has every event.
  const handoff = {
    version: 1,
    execution_id: executionId,
    trial_id: 'trial',
    task_execution_id: randomUUID(),
    task_finished_at: '2026-12-01T10:04:00.000Z',
    outcome: 'failed',
    capture_gaps: [],
    step_result: {
      step_name: 'task',
      agent_result: null,
      verifier_result: null,
      exception_info: {
        exception_type: 'NonZeroAgentExitCodeError',
        exception_message: `Command failed (exit 1): agent\nstdout: ${log}\nstderr: None`,
        exception_traceback: '',
        occurred_at: '2026-12-01T10:04:00.000Z',
      },
      agent_execution: null,
      verifier: null,
    },
  };
  const failure = await readTrialExecutionFailure({
    read: (path) =>
      Promise.resolve(Buffer.from(path.endsWith('.json') ? JSON.stringify(handoff) : log)),
    trial: { ...trialRecord(), status: 'failed' },
    harbor: 'harbor',
    authKind: plan,
  });
  return { status: 'failed' as const, failure };
};

/** One started plan trial whose capture the controller applies, ending as its agent log says. */
const runTrial = async (log: string | null, plan: PlanAuth = 'chatgpt-plan') => {
  const { db, controller } = fixture();
  expect.assert(controller);
  const run = await createFinishedExecution({
    admin: db,
    controller,
    store: s3.store,
    bucket,
    orgId: orgA,
    overrides: { agents: { trials: [{ ...agents[plan], auth: { kind: plan } }] } },
  });
  const trialId = String(run.trialIds[0]);
  const stored =
    await db.execute(sql`UPDATE malm.attempts SET claimed_at=clock_timestamp(),released_at=NULL
    WHERE execution_id=${run.executionId}::uuid AND trial_id=${trialId}
    RETURNING capture,controller_id`);
  const state = trialCaptureStateSchema.parse(stored.rows[0]?.['capture']);
  const native = state.manifest?.attempts[0];
  expect.assert(state.manifest);
  expect.assert(native);
  expect.assert(state.verified);
  state.manifest.attempts[0] = { ...native, ...(await outcome(run.executionId, plan, log)) };
  // The sealed hash must name the changed manifest.
  state.sha256 = canonicalJson(toJsonValue(state.manifest)).hash;
  state.verified = { ...state.verified, sha256: state.sha256 };
  state.state = 'verified';
  await db.execute(sql`UPDATE malm.attempts SET capture=${JSON.stringify(state)}::jsonb
    WHERE execution_id=${run.executionId}::uuid AND trial_id=${trialId}`);
  await applyTrialCapture(
    controller,
    {
      org_id: orgA,
      execution_id: run.executionId,
      request_id: run.requestId,
      controller_id: String(stored.rows[0]?.['controller_id']),
      trial_id: trialId,
      attempt: 1,
    },
    { hash: state.sha256, facts },
  );
  const after = await db.execute(sql`SELECT failure->'cause'->>'message' AS message
    FROM malm.attempts WHERE execution_id=${run.executionId}::uuid AND trial_id=${trialId}`);
  return JSON.stringify(after.rows);
};

const signIn = async () => {
  const { db, servers } = fixture();
  const [saved] = await db
    .select()
    .from(secrets)
    .where(and(eq(secrets.org_id, orgA), eq(secrets.name, 'chatgpt-plan')));
  const response = await servers.publicApi.inject({
    method: saved ? 'PUT' : 'POST',
    url: `/v1/orgs/${orgA}/secrets${saved ? `/${saved.id}` : ''}`,
    headers,
    payload: saved
      ? { expected_revision: saved.revision, value: chatgptLogin }
      : {
          id: randomUUID(),
          name: 'chatgpt-plan',
          use: 'plan',
          auth: { type: 'static' },
          destinations: [],
          value: chatgptLogin,
        },
  });
  expect(response.statusCode).toBeLessThan(300);
};

const list = async (flags: string[] = []) => {
  const result = await runCli(fixture().origin, [...flags, 'ai-providers', 'list'], {
    env: {
      PATH: process.env['PATH'],
      HOME: home,
      MALM_HOME: home,
      MALM_API_KEY: 'malm_synthetic-a',
    },
  });
  expect(result.code).toBe(0);
  return result.stdout;
};

test.skipIf(!dbUrl)(
  'a refused plan login asks for a new sign-in until a sign-in or a later use works',
  async () => {
    await signIn();
    expect((await provider())?.sign_in_required_since).toBeUndefined();

    const message = await runTrial(refused);
    expect(message).toContain('The ChatGPT plan login needs a new sign-in.');
    expect(message).toContain(refused);
    const since = (await provider())?.sign_in_required_since;
    expect(since).toMatch(/^\d{4}-/u);
    // Every reader of the state, `malm status` and the web page included, sees a dead login.
    expect((await provider())?.state).toBe('expired');

    // A second failure keeps the time the login first stopped working.
    await runTrial(refused);
    expect((await provider())?.sign_in_required_since).toBe(since);

    const json = await list();
    expect(json).toContain(`"sign_in_required_since":"${String(since)}"`);
    expect(json).toContain('ai-providers add chatgpt-plan');

    await runTrial(null);
    expect((await provider())?.sign_in_required_since).toBeUndefined();

    await runTrial(refused);
    await signIn();
    expect((await provider())?.sign_in_required_since).toBeUndefined();

    // An ordinary failure says nothing about the login.
    await runTrial('the agent ran out of memory');
    expect((await provider())?.sign_in_required_since).toBeUndefined();
  },
  60_000,
);

test.skipIf(!dbUrl)(
  'the controller sets and clears only the sign-in time, never a plan token or another column',
  async () => {
    const { db, controller } = fixture();
    expect.assert(controller);
    await signIn();
    const saved = async () => {
      const [row] = await db
        .select()
        .from(secrets)
        .where(and(eq(secrets.org_id, orgA), eq(secrets.name, 'chatgpt-plan')));
      expect.assert(row);
      return row;
    };
    const before = await saved();
    const asController = (orgId: string, statement: SQL) =>
      controller.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('malm.org_id', ${orgId}, true)`);
        return tx.execute(statement);
      });

    // Row security hides plan rows from the OAuth refresh grant, so nothing changes.
    const rewrite = await asController(
      orgA,
      sql`UPDATE malm.secrets SET encrypted_token='rewritten' WHERE id=${before.id}::uuid`,
    );
    expect(rewrite.rowCount).toBe(0);
    await expect(
      asController(orgA, sql`UPDATE malm.secrets SET sign_in_required_at=now()`),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    expect(await saved()).toStrictEqual(before);

    // A run takes the login after it was saved; the app and database clocks may differ slightly.
    const record = (orgId: string, refused: boolean) =>
      asController(
        orgId,
        sql`SELECT malm.record_plan_login_use('chatgpt-plan', clock_timestamp() + interval '1 minute', ${refused})`,
      );
    await record(orgB, true);
    expect(await saved()).toStrictEqual(before);
    await record(orgA, true);
    const { sign_in_required_at: since, ...rest } = await saved();
    expect(since).toBeInstanceOf(Date);
    expect({ ...rest, sign_in_required_at: null }).toStrictEqual(before);
    await record(orgA, false);
    expect(await saved()).toStrictEqual(before);
  },
);

const events = (...lines: object[]) => lines.map((line) => JSON.stringify(line)).join('\n');

/** For each plan: the phrases a product can print, and the agent's own report of a refusal. */
const logs: [PlanAuth, string, string[]][] = [
  [
    'claude-plan',
    events(
      {
        type: 'user',
        message: {
          content: [{ type: 'tool_result', content: 'Failed to authenticate. API Error: 401' }],
        },
      },
      { type: 'assistant', message: { content: 'Failed to authenticate. API Error: 401' } },
      { type: 'result', is_error: true, result: 'Reached the maximum number of turns.' },
    ),
    [
      events({
        type: 'result',
        is_error: true,
        api_error_status: 401,
        result: 'Failed to authenticate. API Error: 401 OAuth access token has expired.',
      }),
    ],
  ],
  [
    'chatgpt-plan',
    events(
      {
        type: 'item.completed',
        item: {
          type: 'command_execution',
          aggregated_output: `please log out and sign in again\n${refused}`,
        },
      },
      { type: 'item.completed', item: { type: 'agent_message', text: refused } },
      { type: 'turn.failed', error: { message: 'stream disconnected' } },
    ),
    [
      refused,
      events({
        type: 'turn.failed',
        error: { message: 'Your access token could not be refreshed. Please sign in again.' },
      }),
    ],
  ],
  [
    'opencode-go-plan',
    events({
      type: 'tool_use',
      part: { state: { metadata: { type: 'error', statusCode: 401 } } },
    }),
    [events({ type: 'error', error: { name: 'APIError', data: { statusCode: 401 } } })],
  ],
];

test.skipIf(!dbUrl).each(logs)(
  'only the %s agent saying so marks its login, not what a product printed',
  async (plan, printed, refusals) => {
    const { db } = fixture();
    await db.delete(secrets).where(and(eq(secrets.org_id, orgA), eq(secrets.name, plan)));
    await savePlanLogin(db, orgA, plan);
    const needsSignIn = async () => {
      const [row] = await db
        .select()
        .from(secrets)
        .where(and(eq(secrets.org_id, orgA), eq(secrets.name, plan)));
      return row?.sign_in_required_at !== null;
    };

    await runTrial(printed, plan);
    expect(await needsSignIn()).toBe(false);

    for (const refusal of refusals) {
      await db.update(secrets).set({ sign_in_required_at: null }).where(eq(secrets.name, plan));
      await runTrial(`${printed}\n${refusal}`, plan);
      expect(await needsSignIn()).toBe(true);
    }
  },
  120_000,
);
