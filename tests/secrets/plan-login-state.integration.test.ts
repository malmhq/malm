import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import { applyTrialCapture } from '../../apps/api/src/evals/executions/controller/capture/plans-apply.ts';
import { trialCaptureStateSchema } from '../../apps/api/src/evals/executions/controller/capture/trial-capture.schema.ts';
import { secrets } from '../../apps/api/src/evals/database/tables/secrets.ts';
import { trialExecutionFailureCause } from '../../apps/evals/src/supervision/capture/trial-failure.ts';
import { dbUrl, runCli } from '../support/disposable-postgres.fixture.ts';
import { createFinishedExecution } from '../support/finished-run.fixture.ts';
import { startFakeS3 } from '../support/object-storage.fixture.ts';
import { fixture, headers, orgA, orgB, useSecretSuite } from './secret-suite.fixture.ts';

useSecretSuite();

const bucket = 'plan-login-state';
const chatgptLogin = JSON.stringify({
  auth_mode: 'chatgpt',
  tokens: { access_token: 'synthetic-access', account_id: 'synthetic-account', refresh_token: '' },
});
const refused = 'Failed to refresh token status=400 Bad Request';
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

/** What the capture reports for a trial that ended with this agent error, or completed. */
const outcome = (executionId: string, error: string | null) =>
  error === null
    ? {}
    : {
        status: 'failed' as const,
        failure: trialExecutionFailureCause({
          exception: { exception_type: 'NonZeroAgentExitCodeError', exception_message: error },
          executionId,
          authKind: 'chatgpt-plan',
        }),
      };

/** One started ChatGPT-plan trial whose capture the controller applies, ending as `error` says. */
const runTrial = async (error: string | null) => {
  const { db, controller } = fixture();
  expect.assert(controller);
  const run = await createFinishedExecution({
    admin: db,
    controller,
    store: s3.store,
    bucket,
    orgId: orgA,
    overrides: {
      agents: {
        trials: [
          {
            harness: 'codex',
            model: 'openai/model-a',
            host: 'openai',
            auth: { kind: 'chatgpt-plan' },
          },
        ],
      },
    },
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
  state.manifest.attempts[0] = { ...native, ...outcome(run.executionId, error) };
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
