import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import { executionTrendSchema, hostedEvalConfigSchema } from '@malm/eval-contracts';
import { config as fixtureConfig } from '../../apps/evals/src/execution/rerun.fixture.ts';
import { buildServers } from '../../apps/api/src/server.ts';
import { unusedBuiltIn } from '../../apps/api/src/auth/built-in/unused.fixture.ts';
import { dbUrl, openDisposablePostgres } from '../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../support/object-storage.fixture.ts';
import { enrollOrganization } from '../support/organizations.fixture.ts';

const org = randomUUID();
const evaluation = randomUUID();
const sha = 'a'.repeat(64);
const key = { kind: 'api-key', key_env: 'MODEL_KEY' };
const oldAgents = {
  trials: [
    { kind: 'claude', model: 'claude-sonnet-5-5', auth: key },
    { kind: 'opencode', model: 'opencode-go/glm-5', auth: { kind: 'opencode-go-plan' } },
  ],
  reviewer: { kind: 'codex', model: 'gpt-5.5', auth: key },
  analyst: { kind: 'opencode', model: 'deepseek/deepseek-v4-pro', auth: key },
};
const newAgents = {
  trials: [
    { harness: 'claude', model: 'anthropic/claude-sonnet-5-5', host: 'anthropic', auth: key },
    {
      harness: 'opencode',
      model: 'zai/glm-5',
      host: 'opencode-go',
      auth: { kind: 'opencode-go-plan' },
    },
  ],
  reviewer: { harness: 'codex', model: 'openai/gpt-5.5', host: 'openai', auth: key },
  analyst: {
    harness: 'opencode',
    model: 'deepseek/deepseek-v4-pro',
    host: 'deepseek',
    auth: key,
  },
};

const current = hostedEvalConfigSchema.parse({
  ...fixtureConfig,
  env: { ...fixtureConfig.env, MODEL_KEY: { kind: 'env', from_env: 'MODEL_KEY' } },
  evaluation_id: evaluation,
  agents: newAgents,
});
const old = { ...current, agents: oldAgents };

describe.skipIf(!dbUrl)('the harness, model and host migration', () => {
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let servers: Awaited<ReturnType<typeof buildServers>>;
  let storage: Awaited<ReturnType<typeof startFakeS3>>;
  const executions = [randomUUID(), randomUUID()];

  const seedExecution = async (execution: string, config: object, day: number) => {
    const request = randomUUID();
    await database.admin.execute(sql`INSERT INTO malm.executions
      (id,org_id,evaluation_id,config,selection,status,current_request_id,created_at,created_by_kind,created_by_id)
      VALUES (${execution},${org},${evaluation},${JSON.stringify(config)}::jsonb,'{"trials":[]}'::jsonb,
        'completed',${request},${`2026-01-0${String(day)}T00:00:00.000Z`},'api-key','test')`);
    await database.admin
      .execute(sql`INSERT INTO malm.execution_requests(id,execution_id,org_id,kind,request,resources,request_sha256)
      VALUES (${request},${execution},${org},'submit','{"action_revision":1}'::jsonb,'{}'::jsonb,${sha})`);
    for (const agent of [0, 1]) {
      await database.admin.execute(sql`INSERT INTO malm.attempts
        (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,repetition,status,released_at,checkpoint,capture)
        VALUES (${org},${execution},${`s-0-a-${String(agent)}-r-1`},1,${request},${sha},0,${agent},1,'completed',now(),${JSON.stringify({ sha256: sha })}::jsonb,
          ${JSON.stringify({ outcome: { manifest_sha256: sha, verdict: 'passed' } })}::jsonb)`);
    }
  };

  const migrateAgain = async () => {
    const file = new URL(
      '../../apps/api/migrations-next/0033_agent_harness_host.sql',
      import.meta.url,
    );
    const script = await readFile(file, 'utf8');
    await database.admin.transaction((tx) => tx.execute(sql.raw(script)));
  };

  const stored = async () =>
    (
      await database.admin.execute(
        sql`SELECT config,sealed_config_sha256 FROM malm.executions ORDER BY created_at`,
      )
    ).rows;

  beforeAll(async () => {
    database = await openDisposablePostgres('agent-shape');
    await enrollOrganization(database.admin, org, 'Shapes');
    await database.admin
      .execute(sql`INSERT INTO malm.evaluations(id,org_id,config,created_by_kind,created_by_id)
      VALUES (${evaluation},${org},${JSON.stringify(old)}::jsonb,'api-key','test')`);
    await seedExecution(executions[0] ?? '', old, 1);
    await seedExecution(executions[1] ?? '', current, 2);
    await migrateAgain();
    storage = await startFakeS3('agent-shape');
    servers = await buildServers({
      storage: { store: storage.store, bucket: 'agent-shape' },
      ...unusedBuiltIn,
      pool: await database.connect('malm_api'),
      verifyBuiltInApiKey: () =>
        Promise.resolve({
          actor: { kind: 'api-key', id: 'fixture-key' },
          org_id: org,
          organization_name: 'Shapes',
        }),
    });
  }, 60000);

  afterAll(async () => {
    await servers.publicApi.close();
    await servers.privateApi.close();
    await servers.telemetry.shutdown();
    await storage.close();
    await database.close();
  });

  test('rewrites old configs, keeps the hash their sealed files name, and runs twice', async () => {
    const expected = [
      { config: current, sealed_config_sha256: canonicalJson(toJsonValue(old)).hash },
      { config: current, sealed_config_sha256: null },
    ];
    expect(await stored()).toStrictEqual(expected);
    await migrateAgain();
    expect(await stored()).toStrictEqual(expected);
    const { rows } = await database.admin.execute(sql`SELECT config FROM malm.evaluations`);
    expect(hostedEvalConfigSchema.parse(rows[0]?.['config'])).toStrictEqual(current);
  });

  test('the trend shows the old and new run in the same series', async () => {
    const response = await servers.publicApi.inject({
      url: `/v1/orgs/${org}/evaluations/${evaluation}/trend`,
      headers: { authorization: 'Bearer malm_fixture' },
    });
    expect(response.statusCode, response.body).toBe(200);
    const points = executions.map((execution_id) => ({
      execution_id,
      passed: 1,
      failed: 0,
      total: 1,
    }));
    const scenario_id = current.scenarios[0]?.id;
    expect(executionTrendSchema.parse(response.json()).series).toStrictEqual(
      newAgents.trials.map(({ harness, model, host }) => ({
        scenario_id,
        harness,
        model,
        host,
        points,
      })),
    );
  });
});
