import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { canonicalJson, parseJson, toJsonValue } from '@malm/contracts';
import {
  executionTrendSchema,
  hostedEvalConfigSchema,
  sealTrialSelection,
} from '@malm/eval-contracts';
import { config as fixtureConfig } from '../../apps/evals/src/execution/rerun.fixture.ts';
import { buildServers } from '../../apps/api/src/server.ts';
import { unusedBuiltIn } from '../../apps/api/src/auth/built-in/unused.fixture.ts';
import { migrate } from '../../apps/api/src/database/migrate.ts';
import { migrationJournalSchema } from '../../apps/api/src/config.schema.ts';
import { openDatabase, type Database } from '../../apps/api/src/database/connection.ts';
import { controllerConfig } from '../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { materializePendingExecutions } from '../../apps/api/src/evals/executions/controller/materialization.ts';
import { endReplacedReleaseExecutions } from '../../apps/api/src/evals/executions/controller/release-replaced.ts';
import {
  createSuiteDatabase,
  dbUrl,
  ensureApiRole,
  enableRoleLogin,
  rolePassword,
  type SuiteDatabase,
} from '../support/disposable-postgres.fixture.ts';
import { controllerLoop } from '../flows/execution/controller-loop.fixture.ts';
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

const migrations = fileURLToPath(new URL('../../apps/api/migrations-next/', import.meta.url));

/** The migrations as the release before this one shipped them. */
const previousMigrations = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-previous-'));
  await cp(migrations, directory, { recursive: true });
  const journal = join(directory, 'meta/_journal.json');
  const { entries, ...rest } = migrationJournalSchema.parse(
    parseJson(await readFile(journal, 'utf8')),
  );
  const last = entries.findIndex((entry) => entry.tag === '0033_agent_harness_host');
  await Promise.all(entries.slice(last).map((entry) => rm(join(directory, `${entry.tag}.sql`))));
  await writeFile(journal, JSON.stringify({ ...rest, entries: entries.slice(0, last) }));
  return directory;
};

/** A database on the previous schema, for rows the old release stored. */
const previousDatabase = async () => {
  const created: SuiteDatabase = await createSuiteDatabase('agent-shape');
  const admin = openDatabase(created.url);
  await ensureApiRole(admin);
  const directory = await previousMigrations();
  await migrate(created.url, directory);
  await rm(directory, { recursive: true });
  const pools: Database[] = [admin];
  await enrollOrganization(admin, org, 'Shapes');
  return {
    url: created.url,
    admin,
    connect: async (role: 'malm_api' | 'malm_controller') => {
      await enableRoleLogin(role);
      const url = new URL(created.url);
      url.username = role;
      url.password = rolePassword;
      const pool = openDatabase(url.toString());
      pools.push(pool);
      return pool;
    },
    close: async () => {
      await Promise.all(pools.map((pool) => pool.$client.end()));
      await created.drop();
    },
  };
};

const seedEvaluation = async (admin: Database, id: string, config: object) => {
  await admin.execute(sql`INSERT INTO malm.evaluations(id,org_id,config,created_by_kind,created_by_id)
    VALUES (${id},${org},${JSON.stringify(config)}::jsonb,'api-key','test')`);
};

const resources = {
  concurrency: 1,
  cpu_millis: 500,
  memory_mib: 768,
  disk_mib: 128,
  pids: 192,
  timeout_seconds: 0,
};

const seedExecution = async (
  admin: Database,
  options: {
    id?: string;
    evaluation?: string;
    config: object;
    status?: string;
    selection?: object;
    materialized?: boolean;
    day?: number;
  },
) => {
  const {
    id = randomUUID(),
    evaluation: owner = evaluation,
    config,
    status = 'completed',
    selection = { trials: [] },
    materialized = true,
    day = 1,
  } = options;
  const request = randomUUID();
  await admin.execute(sql`INSERT INTO malm.executions
    (id,org_id,evaluation_id,config,inputs,selection,status,current_request_id,is_materialized,created_at,created_by_kind,created_by_id)
    VALUES (${id},${org},${owner},${JSON.stringify(config)}::jsonb,
      '{"key":"inputs/manifest","sha256":"${sql.raw(sha)}","bytes":100,"revision":1}'::jsonb,
      ${JSON.stringify(selection)}::jsonb,
      ${status},${request},${materialized},${`2026-01-0${String(day)}T00:00:00.000Z`},'api-key','test')`);
  await admin.execute(sql`INSERT INTO malm.execution_requests(id,execution_id,org_id,kind,request,resources,request_sha256)
    VALUES (${request},${id},${org},'submit',${JSON.stringify({
      action: 'execute',
      action_revision: 1,
      request_id: request,
      request_hash: sha,
      state: 'queued',
      requested_by: { kind: 'api-key', id: 'test' },
      requested_at: '2026-01-01T00:00:00.000Z',
    })}::jsonb,
      ${JSON.stringify(resources)}::jsonb,${sha})`);
  return { id, request };
};

const seedAttempt = async (
  admin: Database,
  { id, request }: { id: string; request: string },
  { agent = 0, status }: { agent?: number; status: 'completed' | 'queued' },
) => {
  const done = status === 'completed';
  await admin.execute(sql`INSERT INTO malm.attempts
    (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,repetition,status,released_at,checkpoint,capture)
    VALUES (${org},${id},${`s-0-a-${String(agent)}-r-1`},1,${request},${sha},0,${agent},1,${status},
      ${done ? sql`now()` : sql`NULL`},${done ? JSON.stringify({ sha256: sha }) : null}::jsonb,
      ${done ? JSON.stringify({ outcome: { manifest_sha256: sha, verdict: 'passed' } }) : null}::jsonb)`);
};

/** The hash and the column as stored, oldest first. */
const stored = async (admin: Database) =>
  (
    await admin.execute(
      sql`SELECT config,sealed_config_sha256 FROM malm.executions ORDER BY created_at`,
    )
  ).rows;

describe.skipIf(!dbUrl)('the harness, model and host migration', () => {
  let database: Awaited<ReturnType<typeof previousDatabase>>;
  let servers: Awaited<ReturnType<typeof buildServers>>;
  let storage: Awaited<ReturnType<typeof startFakeS3>>;
  const executions = [randomUUID(), randomUUID()];
  // Numbers JavaScript writes with an exponent, where PostgreSQL's own text does not.
  const numbers = {
    ...old,
    tolerances: [1e-7, -1.25e-9, 0.000001, 1.5, 1e21, -2.5e25, 0],
    // Keys JavaScript and a code point sort put in a different order.
    keys: { '\u{1F600}': 1, '\uE000': 2, '\uFFFD': 3, a: 4, 'a\uE000': 5, 'a\u{1F600}': 6 },
  };

  beforeAll(async () => {
    database = await previousDatabase();
    const other = randomUUID();
    await seedEvaluation(database.admin, evaluation, old);
    await seedEvaluation(database.admin, other, numbers);
    for (const [index, id] of executions.entries()) {
      const execution = await seedExecution(database.admin, { id, config: old, day: index + 1 });
      await seedAttempt(database.admin, execution, { status: 'completed' });
      await seedAttempt(database.admin, execution, { agent: 1, status: 'completed' });
    }
    await seedExecution(database.admin, { evaluation: other, config: numbers, day: 3 });
    await migrate(database.url);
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
  }, 120000);

  afterAll(async () => {
    await servers.publicApi.close();
    await servers.privateApi.close();
    await servers.telemetry.shutdown();
    await storage.close();
    await database.close();
  });

  test('rewrites old configs, keeps the hash their sealed files name, and runs twice', async () => {
    const hashed = (config: object) => canonicalJson(toJsonValue(config)).hash;
    const expected = [
      { config: current, sealed_config_sha256: hashed(old) },
      { config: current, sealed_config_sha256: hashed(old) },
      {
        config: { ...current, tolerances: numbers.tolerances, keys: numbers.keys },
        sealed_config_sha256: hashed(numbers),
      },
    ];
    expect(await stored(database.admin)).toStrictEqual(expected);
    const script = await readFile(join(migrations, '0033_agent_harness_host.sql'), 'utf8');
    await database.admin.transaction((tx) => tx.execute(sql.raw(script)));
    expect(await stored(database.admin)).toStrictEqual(expected);
    const { rows } = await database.admin.execute(
      sql`SELECT config FROM malm.evaluations WHERE id=${evaluation}`,
    );
    expect(hostedEvalConfigSchema.parse(rows[0]?.['config'])).toStrictEqual(current);
  });

  test('the trend shows both old runs in the same series', async () => {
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

describe.skipIf(!dbUrl)('a stored row the new schema would refuse', () => {
  let database: Awaited<ReturnType<typeof previousDatabase>>;
  const spaced = randomUUID();
  const twice = randomUUID();
  const trial = { kind: 'claude', model: 'claude-sonnet-5-5', auth: key };

  beforeAll(async () => {
    database = await previousDatabase();
    await seedEvaluation(database.admin, spaced, {
      ...old,
      agents: { trials: [{ ...trial, model: 'claude sonnet' }] },
    });
    await seedEvaluation(database.admin, evaluation, old);
    await seedExecution(database.admin, {
      id: twice,
      config: {
        ...old,
        agents: { trials: [trial, { ...trial, model: 'anthropic/claude-sonnet-5-5' }] },
      },
    });
  }, 120000);

  afterAll(() => database.close());

  test('stops the migration, names each row and changes nothing', async () => {
    const before = await database.admin.execute(
      sql`SELECT config FROM malm.evaluations UNION ALL SELECT config FROM malm.executions`,
    );
    await expect(migrate(database.url)).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(
        new RegExp(`(?=.*evaluations ${spaced})(?=.*executions ${twice})`, 's'),
      ),
    );
    const after = await database.admin.execute(
      sql`SELECT config FROM malm.evaluations UNION ALL SELECT config FROM malm.executions`,
    );
    expect(after.rows).toStrictEqual(before.rows);
    await database.admin.execute(sql`DELETE FROM malm.execution_requests`);
    await database.admin.execute(sql`DELETE FROM malm.executions`);
    await database.admin.execute(sql`DELETE FROM malm.evaluations WHERE id=${spaced}`);
    await migrate(database.url);
  });
});

describe.skipIf(!dbUrl)('runs still unfinished when the server is upgraded', () => {
  let database: Awaited<ReturnType<typeof previousDatabase>>;
  let pool: Database;
  let storage: Awaited<ReturnType<typeof startFakeS3>>;
  const controller = randomUUID();
  const manifest = { manifest: sealTrialSelection(current), trials: [] };
  const seeded = { queued: '', running: '', finalizing: '' };

  /** What the old controller had recorded for a run it was working on. */
  const claimed = async (execution: { id: string; request: string }, phase: string) => {
    await database.admin.execute(sql`INSERT INTO malm.execution_states(execution_id,org_id,action)
      VALUES (${execution.id},${org},${JSON.stringify({
        protocol: 'controller_execution_action_v1',
        scope: {
          org_id: org,
          evaluation_id: evaluation,
          execution_id: execution.id,
          request_id: execution.request,
          controller_id: controller,
          action_revision: 1,
        },
        phase,
        state: 'claimed',
        artifact_sha256: 'c'.repeat(64),
        resources,
      })}::jsonb)`);
  };

  beforeAll(async () => {
    database = await previousDatabase();
    await seedEvaluation(database.admin, evaluation, old);
    const unfinished = { config: old, selection: manifest };
    const queued = await seedExecution(database.admin, {
      ...unfinished,
      status: 'queued',
      materialized: false,
    });
    const running = await seedExecution(database.admin, { ...unfinished, status: 'running' });
    await seedAttempt(database.admin, running, { status: 'queued' });
    await claimed(running, 'trials');
    const finalizing = await seedExecution(database.admin, {
      ...unfinished,
      status: 'finalizing',
    });
    await seedAttempt(database.admin, finalizing, { status: 'completed' });
    await claimed(finalizing, 'report');
    Object.assign(seeded, {
      queued: queued.id,
      running: running.id,
      finalizing: finalizing.id,
    });
    await migrate(database.url);
    pool = await database.connect('malm_controller');
    storage = await startFakeS3('agent-shape-upgrade');
  }, 120000);

  afterAll(async () => {
    await storage.close();
    await database.close();
  });

  test('the new controller ends every one as failed and says the release was replaced', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'malm-upgrade-'));
    const config = controllerConfig({
      CONTROLLER_ID: controller,
      CONTROLLER_STATE_DIRECTORY: directory,
    });
    const reported: unknown[] = [];
    const loop = controllerLoop({ config, pool, store: storage.store }, (error) =>
      reported.push(error),
    );
    await endReplacedReleaseExecutions(loop);
    await rm(directory, { recursive: true });
    expect(reported).toStrictEqual([]);
    const { rows } = await database.admin.execute(sql`SELECT e.id,e.status,
      s.action->>'failure' AS failure,s.action->'failure_cause'->>'code' AS code
      FROM malm.executions e LEFT JOIN malm.execution_states s ON s.execution_id=e.id
      ORDER BY e.id`);
    expect(rows).toStrictEqual(
      Object.values(seeded)
        .toSorted()
        .map((id) => ({
          id,
          status: 'failed',
          failure: 'release_replaced',
          code: 'CONTROLLER_RELEASE_REPLACED',
        })),
    );
  });

  test('one run that cannot be materialized does not stop the others', async () => {
    const selection = (config: typeof current) => ({
      manifest: sealTrialSelection(config),
      trials: [],
    });
    const queued = { config: current, status: 'queued', materialized: false };
    // Sealed to another config, so materializing it throws; the older one goes first.
    const bad = await seedExecution(database.admin, {
      ...queued,
      selection: selection({ ...current, name: 'Another config' }),
    });
    const good = await seedExecution(database.admin, { ...queued, selection: selection(current) });
    const config = controllerConfig({ CONTROLLER_ID: controller });
    const reported: unknown[] = [];
    const loop = controllerLoop({ config, pool, store: storage.store }, (error) =>
      reported.push(error),
    );
    const state = async () =>
      (
        await database.admin.execute(sql`SELECT e.id,e.status,e.is_materialized,
          s.action->'failure_cause'->>'code' AS code
          FROM malm.executions e LEFT JOIN malm.execution_states s ON s.execution_id=e.id
          WHERE e.id IN (${bad.id},${good.id}) ORDER BY e.is_materialized`)
      ).rows;
    /** One pass, as if the retry delay had elapsed. */
    const pass = async () => {
      loop.retryAfter.clear();
      await materializePendingExecutions(loop);
    };
    const expanded = { id: good.id, status: 'queued', is_materialized: true, code: null };
    for (let attempt = 1; attempt < 5; attempt++) {
      await pass();
    }
    expect(await state()).toStrictEqual([
      { id: bad.id, status: 'queued', is_materialized: false, code: null },
      expanded,
    ]);
    await pass();
    await pass();
    expect(await state()).toStrictEqual([
      {
        id: bad.id,
        status: 'failed',
        is_materialized: false,
        code: 'CONTROLLER_MATERIALIZATION_FAILED',
      },
      expanded,
    ]);
    expect(loop.materializationFailures.get(bad.id)).toBe(5);
    expect(reported).toStrictEqual([]);
  });
});
