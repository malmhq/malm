import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify, stripVTControlCharacters } from 'node:util';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { jsonObjectSchema, parseJson } from '@malm/contracts';
import { executionTrendSchema, hostedEvalConfigSchema } from '@malm/eval-contracts';
import { config as fixtureConfig } from '../../apps/evals/src/execution/rerun.fixture.ts';
import { buildServers } from '../../apps/api/src/server.ts';
import { unusedBuiltIn } from '../../apps/api/src/auth/built-in/unused.fixture.ts';
import { dbUrl, openDisposablePostgres, runCli } from '../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../support/object-storage.fixture.ts';
import { enrollOrganization } from '../support/organizations.fixture.ts';

const id = (n: number) => `76200000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const org = id(1);
const other = id(2);
const evaluation = id(10);
const unrun = id(11);
const foreign = id(12);
const at = (day: number) => `2026-01-${String(day).padStart(2, '0')}T00:00:00.000Z`;
const sha = 'a'.repeat(64);
const graded = 'b'.repeat(64);

type Verdict = 'passed' | 'failed' | 'incomplete' | null;
/** One attempt: scenario, agent, repetition, attempt number, status and capture verdict. */
type Seeded = [
  scenario: number,
  agent: number,
  repetition: number,
  attempt: number,
  status: string,
  verdict: Verdict,
];

const config = hostedEvalConfigSchema.parse({
  ...fixtureConfig,
  evaluation_id: evaluation,
  scenarios: fixtureConfig.scenarios.slice(0, 2),
});

const trialId = (scenario: number, agent: number, repetition: number) =>
  `s-${String(scenario)}-a-${String(agent)}-r-${String(repetition)}`;

/** Runs the built CLI on a terminal, where it prints for people instead of JSON. */
const runCliOnTerminal = async (args: string[], env: NodeJS.ProcessEnv) => {
  const { stdout } = await promisify(execFile)(
    'python3',
    [
      '-c',
      'import os,pty,sys; sys.exit(os.waitstatus_to_exitcode(pty.spawn(sys.argv[1:])))',
      process.execPath,
      fileURLToPath(new URL('../../apps/cli/dist/index.js', import.meta.url)),
      ...args,
    ],
    { env, timeout: 30000 },
  );
  return stripVTControlCharacters(stdout);
};

/** Runs, oldest first. `n` is also the day. */
const runs: {
  n: number;
  status: string;
  version: string | null;
  revision: number | null;
  trials: Seeded[];
}[] = [
  {
    n: 1,
    status: 'completed',
    version: null,
    revision: null,
    trials: [[0, 0, 1, 1, 'completed', 'passed']],
  },
  {
    n: 2,
    status: 'completed',
    version: '0.3.1',
    revision: 4,
    trials: [
      [0, 0, 1, 1, 'completed', 'passed'],
      [0, 0, 2, 1, 'completed', 'incomplete'],
      [1, 1, 1, 1, 'completed', 'failed'],
    ],
  },
  // A failed trial makes the run failed; only the latest attempt of a retried trial counts.
  {
    n: 3,
    status: 'failed',
    version: '0.3.2',
    revision: 5,
    trials: [
      [0, 0, 1, 1, 'failed', null],
      [0, 0, 1, 2, 'completed', 'passed'],
      [1, 1, 1, 1, 'failed', null],
    ],
  },
  // Being graded again, and it covered one scenario only.
  {
    n: 4,
    status: 'queued',
    version: '0.3.3',
    revision: 5,
    trials: [[0, 0, 1, 1, 'completed', 'passed']],
  },
  // Running.
  {
    n: 5,
    status: 'running',
    version: '0.3.4',
    revision: 6,
    trials: [
      [0, 0, 1, 1, 'completed', 'passed'],
      [1, 1, 1, 1, 'running', null],
    ],
  },
  // Every attempt ended, but the first grading has not finished.
  {
    n: 6,
    status: 'running',
    version: '0.3.5',
    revision: 7,
    trials: [[0, 0, 1, 1, 'completed', 'passed']],
  },
  {
    n: 7,
    status: 'finalizing',
    version: '0.3.6',
    revision: 8,
    trials: [[0, 0, 1, 1, 'completed', 'passed']],
  },
];

describe.skipIf(!dbUrl)('the trend of an evaluation', () => {
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let servers: Awaited<ReturnType<typeof buildServers>>;
  let origin: string;
  let storage: Awaited<ReturnType<typeof startFakeS3>>;
  let home: string;

  const seedEvaluation = (evaluationId: string, orgId: string) =>
    database.admin
      .execute(sql`INSERT INTO malm.evaluations(id,org_id,config,created_by_kind,created_by_id)
      VALUES (${evaluationId},${orgId},${JSON.stringify({ ...config, evaluation_id: evaluationId })}::jsonb,'api-key','test')`);

  const seedExecution = async ({ n, status, version, revision, trials }: (typeof runs)[number]) => {
    const execution = id(100 + n);
    const request = id(200 + n);
    const stored = {
      ...config,
      ...(version ? { source: { kind: 'npm', package: 'inventory', version } } : {}),
    };
    const inputs = revision
      ? JSON.stringify({ key: 'inputs/manifest', sha256: sha, bytes: 1, revision })
      : null;
    // Run 4 was graded twice (revisions 2 and 3 of its requests) and is queued for grading again.
    const [kind, work] =
      n === 4 ? ['grade', { action_revision: 4 }] : ['submit', { action_revision: 1 }];
    await database.admin.execute(sql`INSERT INTO malm.executions
      (id,org_id,evaluation_id,config,inputs,selection,status,current_request_id,created_at,created_by_kind,created_by_id)
      VALUES (${execution},${org},${evaluation},${JSON.stringify(stored)}::jsonb,${inputs}::jsonb,
        '{"trials":[]}'::jsonb,${status},${request},${at(n)},'api-key','test')`);
    await database.admin
      .execute(sql`INSERT INTO malm.execution_requests(id,execution_id,org_id,kind,request,resources,request_sha256)
      VALUES (${request},${execution},${org},${kind},${JSON.stringify(work)}::jsonb,'{}'::jsonb,${sha})`);
    for (const [scenario, agent, repetition, attempt, trialStatus, verdict] of trials) {
      const completed = trialStatus === 'completed';
      await database.admin.execute(sql`INSERT INTO malm.attempts
        (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,repetition,status,released_at,checkpoint,capture)
        VALUES (${org},${execution},${trialId(scenario, agent, repetition)},${attempt},${request},${sha},
          ${scenario},${agent},${repetition},${trialStatus},${trialStatus === 'running' ? null : at(n)},
          ${completed ? JSON.stringify({ sha256: sha }) : null}::jsonb,
          ${verdict ? JSON.stringify({ outcome: { manifest_sha256: sha, verdict } }) : null}::jsonb)`);
    }
  };

  /** A verified grade of run 4's trial, by an earlier request of that action revision. */
  const seedGrade = async (actionRevision: number, verdict: Verdict) => {
    const request = id(210 + actionRevision);
    await database.admin
      .execute(sql`INSERT INTO malm.execution_requests(id,execution_id,org_id,kind,request,resources,request_sha256,superseded_at)
      VALUES (${request},${id(104)},${org},'grade',${JSON.stringify({ action_revision: actionRevision })}::jsonb,'{}'::jsonb,${sha},now())`);
    await database.admin.execute(sql`INSERT INTO malm.trial_actions
      (org_id,execution_id,request_id,trial_id,attempt,kind,state,grade_id,native_checkpoint,checkpoint,outcome)
      VALUES (${org},${id(104)},${request},${trialId(0, 0, 1)},1,'grade','verified',${id(300 + actionRevision)},'{}'::jsonb,
        ${JSON.stringify({ sha256: graded })}::jsonb,
        ${JSON.stringify({ source_sha256: sha, checkpoint: { sha256: graded }, verdict })}::jsonb)`);
  };

  beforeAll(async () => {
    database = await openDisposablePostgres('trend');
    await enrollOrganization(database.admin, org, 'Trend');
    await enrollOrganization(database.admin, other, 'Other');
    await seedEvaluation(evaluation, org);
    await seedEvaluation(unrun, org);
    await seedEvaluation(foreign, other);
    for (const run of runs) {
      await seedExecution(run);
    }
    await seedGrade(2, 'incomplete');
    await seedGrade(3, 'failed');
    storage = await startFakeS3('trend');
    servers = await buildServers({
      storage: { store: storage.store, bucket: 'trend' },
      ...unusedBuiltIn,
      pool: await database.connect('malm_api'),
      verifyBuiltInApiKey: () =>
        Promise.resolve({
          actor: { kind: 'api-key', id: 'fixture-key' },
          org_id: org,
          organization_name: 'Trend',
        }),
    });
    origin = await servers.publicApi.listen({ host: '127.0.0.1', port: 0 });
    home = await mkdtemp(join(tmpdir(), 'malm-trend-'));
  }, 60000);

  afterAll(async () => {
    await servers.publicApi.close();
    await servers.privateApi.close();
    await servers.telemetry.shutdown();
    await storage.close();
    await database.close();
    await rm(home, { recursive: true, force: true });
  });

  const get = (target: string, query = '') =>
    servers.publicApi.inject({
      url: `/v1/orgs/${org}/evaluations/${target}/trend${query}`,
      headers: { authorization: 'Bearer malm_fixture' },
    });
  const read = async (query = '') => {
    const response = await get(evaluation, query);
    expect(response.statusCode, response.body).toBe(200);
    return executionTrendSchema.parse(response.json());
  };
  const run = (
    n: number,
    [product_version, evaluation_revision]: [string | null, number | null],
    [trials_passed, trials_failed, trials_total]: [number, number, number],
  ) => ({
    id: id(100 + n),
    created_at: at(n),
    product_version,
    commit: null,
    branch: null,
    evaluation_revision,
    trials_passed,
    trials_failed,
    trials_total,
  });
  const point = (n: number, [passed, failed, total]: [number, number, number]) => ({
    execution_id: id(100 + n),
    passed,
    failed,
    total,
  });
  const first = {
    scenario_id: 'scenario-0',
    harness: 'codex',
    model: 'openai/model-a',
    host: 'openai',
  };
  const second = {
    scenario_id: 'scenario-1',
    harness: 'claude',
    model: 'anthropic/model-b',
    host: 'anthropic',
  };

  test('returns the ended and first-graded runs oldest first, with their latest attempts and grades', async () => {
    const all = await read();
    expect(all).toStrictEqual({
      executions: [
        run(1, [null, null], [1, 0, 1]),
        run(2, ['0.3.1', 4], [1, 1, 3]),
        run(3, ['0.3.2', 5], [1, 0, 2]),
        run(4, ['0.3.3', 5], [0, 1, 1]),
      ],
      series: [
        {
          ...first,
          points: [
            point(1, [1, 0, 1]),
            point(2, [1, 0, 2]),
            point(3, [1, 0, 1]),
            point(4, [0, 1, 1]),
          ],
        },
        { ...second, points: [point(2, [0, 1, 1]), point(3, [0, 0, 1])] },
      ],
    });
    expect(await read('?limit=30')).toStrictEqual(all);
  });

  test('limit=2 returns the latest two ended runs', async () => {
    expect(await read('?limit=2')).toStrictEqual({
      executions: [run(3, ['0.3.2', 5], [1, 0, 2]), run(4, ['0.3.3', 5], [0, 1, 1])],
      series: [
        { ...first, points: [point(3, [1, 0, 1]), point(4, [0, 1, 1])] },
        { ...second, points: [point(3, [0, 0, 1])] },
      ],
    });
  });

  test('refuses a limit out of range and hides unknown and foreign evaluations', async () => {
    for (const query of ['?limit=31', '?limit=0']) {
      const response = await get(evaluation, query);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
    }
    for (const target of [id(99), foreign]) {
      const response = await get(target);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
    }
    expect((await get(unrun)).json()).toStrictEqual({ executions: [], series: [] });
  });

  test('the built CLI prints the same data', async () => {
    const env = {
      PATH: process.env['PATH'],
      HOME: home,
      MALM_HOME: home,
      MALM_API_KEY: 'malm_key',
    };
    for (const [flags, query] of [
      [['--limit', '2'], '?limit=2'],
      [[], ''],
    ] as const) {
      const result = await runCli(origin, ['eval', 'trend', '--evaluation', evaluation, ...flags], {
        env,
      });
      expect(result.code, result.stdout || result.stderr).toBe(0);
      const output = jsonObjectSchema.parse(parseJson(result.stdout));
      expect(output['data']).toStrictEqual(await read(query));
    }
    const refused = await runCli(origin, ['eval', 'trend', '--evaluation', id(99)], { env });
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).toContain('Evaluation not found.');
    const overLimit = await runCli(
      origin,
      ['eval', 'trend', '--evaluation', evaluation, '--limit', '31'],
      { env },
    );
    expect(overLimit.code).toBe(2);
    expect(parseJson(overLimit.stdout)).toMatchObject({
      error: {
        code: 'INVALID_ARGUMENTS',
        message: 'Use a valid evaluation ID and a --limit from 1 to 30.',
      },
    });
  });

  test('the built CLI prints the runs and each scenario and agent on a terminal', async () => {
    const printed = await runCliOnTerminal(
      [
        '--api-origin',
        origin,
        '--allow-loopback-http',
        'eval',
        'trend',
        '--evaluation',
        evaluation,
        '--limit',
        '2',
      ],
      { PATH: process.env['PATH'], HOME: home, MALM_HOME: home, MALM_API_KEY: 'malm_key' },
    );
    for (const line of [
      `Run 1          ${id(103)} · ${at(3)} · version 0.3.2 · revision 5 · 1 passed, 0 failed, 2 total`,
      `Run 2          ${id(104)} · ${at(4)} · version 0.3.3 · revision 5 · 0 passed, 1 failed, 1 total`,
      'scenario-0     codex openai/model-a · run 1 · 1 passed, 0 failed, 1 total',
      'scenario-0     codex openai/model-a · run 2 · 0 passed, 1 failed, 1 total',
      'scenario-1     claude anthropic/model-b · run 1 · 0 passed, 0 failed, 1 total',
    ]) {
      expect(printed.replaceAll(/[\r\n│ ]+/gu, ' ')).toContain(line.replaceAll(/ +/gu, ' '));
    }
  });
});
