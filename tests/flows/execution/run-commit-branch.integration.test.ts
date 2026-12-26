import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jsonObjectSchema, parseJson, resourceIdSchema } from '@malm/contracts';
import { executionListSchema, executionTrendSchema } from '@malm/eval-contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildServers } from '../../../apps/api/src/server.ts';
import { unusedBuiltIn } from '../../../apps/api/src/auth/built-in/unused.fixture.ts';
import { secretCipher } from '../../../apps/api/src/secrets/encryption.ts';
import {
  dbUrl,
  openDisposablePostgres,
  runCli,
} from '../../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../../support/object-storage.fixture.ts';
import { enrollOrganization } from '../../support/organizations.fixture.ts';

const org = '75800000-0000-4000-8000-000000000001';
const other = '75800000-0000-4000-8000-000000000002';
const keys = new Map([
  ['malm_git-key', org],
  ['malm_git-other-key', other],
]);
const config = {
  name: 'Commit and branch fixture',
  company: { id: 'inventory', name: 'Inventory', product: { id: 'mcp', name: 'MCP' } },
  interface: { kind: 'mcp-http', server_name: 'inventory', url: 'https://example.invalid/mcp' },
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
  settings: { repetitions: 1, concurrency: 1 },
  scenarios: [
    {
      id: 'inventory-list',
      prompt: 'List inventory items.',
      requirements: [
        { id: 'output', kind: 'file', path: '/workspace/result', expect: { exists: true } },
      ],
    },
  ],
};
const head = 'a'.repeat(40);
const merge = 'b'.repeat(40);

describe.skipIf(!dbUrl)('the commit and branch of a run', () => {
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let servers: Awaited<ReturnType<typeof buildServers>>;
  let storage: Awaited<ReturnType<typeof startFakeS3>>;
  let origin: string;
  let directory: string;
  const evaluations = new Map<string, string>();

  const cli = async (
    args: string[],
    extra: NodeJS.ProcessEnv = {},
    { key = 'malm_git-key', project = 'project' } = {},
  ) => {
    const home = join(directory, key);
    const result = await runCli(origin, args, {
      cwd: join(home, project),
      env: {
        PATH: process.env['PATH'],
        HOME: home,
        MALM_HOME: home,
        MALM_API_KEY: key,
        DEEPSEEK_API_KEY: 'sk-fixture',
        ...extra,
      },
    });
    const output = jsonObjectSchema.parse(parseJson(result.stdout.trim().split('\n').at(-1) ?? ''));
    return { ...result, output };
  };
  const succeed = async (...args: Parameters<typeof cli>) => {
    const result = await cli(...args);
    expect(result.code, result.stdout || result.stderr).toBe(0);
    return { ...result, data: jsonObjectSchema.parse(result.output['data']) };
  };
  const execute = async (flags: string[] = [], env: NodeJS.ProcessEnv = {}, key?: string) => {
    const evaluation = evaluations.get(key ?? 'malm_git-key') ?? '';
    const result = await succeed(['eval', 'execute', '--evaluation', evaluation, ...flags], env, {
      ...(key ? { key } : {}),
    });
    return {
      id: resourceIdSchema.parse(jsonObjectSchema.parse(result.data['execution'])['execution_id']),
      receipt: result.data['receipt_path'],
      stderr: result.stderr,
    };
  };
  const listed = async (id: string) => {
    const { data } = await succeed(['execution', 'list', '--limit', '100']);
    const item = executionListSchema.shape.items.parse(data['items']).find((row) => row.id === id);
    return [item?.commit, item?.branch];
  };
  /** There is no controller here, so a run is ended in SQL. */
  const setStatus = (id: string, status: string) =>
    database.admin.execute(
      sql`UPDATE malm.executions SET status=${status}, is_materialized=true WHERE id=${id}::uuid`,
    );
  const get = (query: string, key = 'malm_git-key') =>
    fetch(
      `${origin}/v1/orgs/${keys.get(key) ?? ''}/evaluations/${evaluations.get('malm_git-key') ?? ''}/trend${query}`,
      { headers: { authorization: `Bearer ${key}` } },
    );
  const compare = async (execution: string, branch: string) => {
    const response = await get(`?execution_id=${execution}&base_branch=${branch}`);
    const body: unknown = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    return executionTrendSchema.parse(body);
  };

  beforeAll(async () => {
    database = await openDisposablePostgres('run_git');
    await enrollOrganization(database.admin, org, 'Git');
    await enrollOrganization(database.admin, other, 'Other');
    storage = await startFakeS3('run-git');
    servers = await buildServers({
      ...unusedBuiltIn,
      secrets: secretCipher({ active: 'test', keys: { test: 'ab'.repeat(32) } }),
      pool: await database.connect('malm_api'),
      storage: { store: storage.store, bucket: 'run-git' },
      verifyBuiltInApiKey: (key) =>
        Promise.resolve({
          actor: { kind: 'api-key' as const, id: key },
          org_id: keys.get(key) ?? '',
        }),
    });
    origin = await servers.publicApi.listen({ host: '127.0.0.1', port: 0 });
    directory = await realpath(await mkdtemp(join(tmpdir(), 'malm-run-git-')));
    for (const key of keys.keys()) {
      const project = join(directory, key, 'project');
      await mkdir(project, { recursive: true });
      await writeFile(join(project, 'eval.json'), JSON.stringify(config));
      await writeFile(join(project, 'input.bin'), 'x');
      await succeed(
        ['secrets', 'add', 'deepseek', '--use', 'model', '--from-env', 'DEEPSEEK_API_KEY'],
        {},
        { key },
      );
      const setup = await succeed(['eval', 'setup', '--input', 'input.bin'], {}, { key });
      evaluations.set(key, resourceIdSchema.parse(setup.data['evaluation_id']));
    }
  }, 90000);

  afterAll(async () => {
    await servers.publicApi.close();
    await servers.privateApi.close();
    await servers.telemetry.shutdown();
    await storage.close();
    await database.close();
    await rm(directory, { recursive: true, force: true });
  });

  test('a run records what it was given, and nothing outside CI', async () => {
    const bare = await execute([], { GITHUB_SHA: head, GITHUB_REF_NAME: 'main' });
    expect(await listed(bare.id)).toStrictEqual([null, null]);
    const given = await execute(['--commit', head, '--branch', 'feature/a']);
    expect(await listed(given.id)).toStrictEqual([head, 'feature/a']);
    const rows = await database.admin.execute(
      sql`SELECT git FROM malm.executions WHERE id=${bare.id}::uuid`,
    );
    expect(rows.rows).toStrictEqual([{ git: null }]);
  }, 60000);

  test('GitHub push, tag and pull request events are detected, and flags win', async () => {
    const actions = { GITHUB_ACTIONS: 'true', GITHUB_SHA: merge };
    const push = { ...actions, GITHUB_EVENT_NAME: 'push', GITHUB_REF_TYPE: 'branch' };
    const pushed = await execute([], { ...push, GITHUB_REF_NAME: 'main' });
    expect(await listed(pushed.id)).toStrictEqual([merge, 'main']);
    const tagged = await execute([], { ...push, GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1' });
    expect(await listed(tagged.id)).toStrictEqual([merge, null]);

    const event = join(directory, 'event.json');
    const repo = { full_name: 'inventory/mcp' };
    await writeFile(
      event,
      JSON.stringify({
        pull_request: { head: { sha: head, ref: 'topic', repo }, base: { repo } },
      }),
    );
    const pullRequest = {
      ...actions,
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: event,
      GITHUB_HEAD_REF: 'topic',
      GITHUB_REF_NAME: '7/merge',
      GITHUB_REF_TYPE: 'branch',
    };
    expect(await listed((await execute([], pullRequest)).id)).toStrictEqual([head, 'topic']);
    const overridden = await execute(['--branch', 'chosen'], pullRequest);
    expect(await listed(overridden.id)).toStrictEqual([head, 'chosen']);

    const target = await execute([], {
      ...pullRequest,
      GITHUB_EVENT_NAME: 'pull_request_target',
      GITHUB_REF_NAME: 'main',
    });
    expect(await listed(target.id)).toStrictEqual([head, 'topic']);
    const commitOnly = await execute(['--commit', 'c'.repeat(40)], pullRequest);
    expect(await listed(commitOnly.id)).toStrictEqual(['c'.repeat(40), 'topic']);

    const malformed = join(directory, 'malformed.json');
    await writeFile(malformed, '{"pull_request":');
    const unreadable = await execute([], { ...pullRequest, GITHUB_EVENT_PATH: malformed });
    expect(await listed(unreadable.id)).toStrictEqual([null, 'topic']);
    expect(unreadable.stderr).toContain(
      'Warning: Skipped the detected commit: the event payload at GITHUB_EVENT_PATH could not be read',
    );

    const fork = join(directory, 'fork.json');
    for (const repo of [{ full_name: 'someone/mcp' }, null]) {
      await writeFile(
        fork,
        JSON.stringify({
          pull_request: {
            head: { sha: head, ref: 'main', repo },
            base: { repo: { full_name: 'inventory/mcp' } },
          },
        }),
      );
      const forked = await execute([], {
        ...pullRequest,
        GITHUB_EVENT_PATH: fork,
        GITHUB_HEAD_REF: 'main',
      });
      expect(await listed(forked.id)).toStrictEqual([head, null]);
      expect(forked.stderr).toContain(
        'Warning: Skipped the detected branch: the pull request is from a fork',
      );
    }

    const emptySha = await execute([], { ...push, GITHUB_SHA: '', GITHUB_REF_NAME: 'main' });
    expect(await listed(emptySha.id)).toStrictEqual([null, 'main']);
    expect(emptySha.stderr).toContain('Warning: Skipped the detected commit: GITHUB_SHA is empty');

    const noPayload = await execute([], { ...pullRequest, GITHUB_EVENT_PATH: `${event}.gone` });
    expect(await listed(noPayload.id)).toStrictEqual([null, 'topic']);
    expect(noPayload.stderr).toContain('Warning: Skipped the detected commit');
  }, 60000);

  test('a bad flag stops the run; a bad detected value is skipped with a warning', async () => {
    const evaluation = evaluations.get('malm_git-key') ?? '';
    for (const flags of [
      ['--commit', 'not-a-sha'],
      ['--branch', 'two words'],
      ['--branch', 'a'.repeat(256)],
      // Each of these is invisible, so the name would look like `main` without being it.
      ...['\u3164', '\u115F', '\u1160', '\uFFA0', '\u2800', '\u034F', '\uFE0F', '\u{E0100}'].map(
        (invisible) => ['--branch', `main${invisible}`],
      ),
    ]) {
      const refused = await cli(['eval', 'execute', '--evaluation', evaluation, ...flags]);
      expect(refused.code, refused.stdout).toBe(2);
      expect(refused.output['error']).toMatchObject({ code: 'INVALID_ARGUMENTS' });
    }
    const detected = await execute([], {
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'push',
      GITHUB_SHA: head,
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'hidden\u200Bname',
    });
    expect(detected.stderr).toContain('Warning: Skipped the detected branch');
    expect(await listed(detected.id)).toStrictEqual([head, null]);
  }, 60000);

  test('a retried submit keeps one run, and a changed commit on the request is refused', async () => {
    const first = await execute(['--commit', head, '--branch', 'retry']);
    const count = async () =>
      (await database.admin.execute(sql`SELECT count(*)::int AS n FROM malm.executions`)).rows;
    const before = await count();
    const receiptPath = first.receipt;
    expect.assert(typeof receiptPath === 'string');
    const resumed = await execute(['--resume', receiptPath]);
    expect(resumed.id).toBe(first.id);
    const receipt = jsonObjectSchema.parse(parseJson(await readFile(receiptPath, 'utf8')));
    const response = await fetch(`${origin}/v1/orgs/${org}/executions`, {
      method: 'POST',
      headers: { authorization: 'Bearer malm_git-key', 'content-type': 'application/json' },
      body: JSON.stringify({ ...jsonObjectSchema.parse(receipt['request']), commit: merge }),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: 'EXECUTION_REQUEST_CONFLICT' },
    });
    expect(await count()).toStrictEqual(before);
  }, 60000);

  /** A run whose trials have these attempts, graded again so that it settled as failed. */
  const regraded = async (branch: string, attempts: string[]) => {
    const { id } = await execute(['--branch', branch]);
    for (const [index, status] of attempts.entries()) {
      await database.admin.execute(sql`INSERT INTO malm.attempts
        (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,
         repetition,status,released_at)
        SELECT org_id,id,'trial-1',${index + 1},current_request_id,repeat('a',64),0,0,1,${status},now()
        FROM malm.executions WHERE id=${id}::uuid`);
    }
    await database.admin.execute(
      sql`UPDATE malm.execution_requests SET kind='grade' WHERE execution_id=${id}::uuid`,
    );
    await setStatus(id, 'failed');
    return id;
  };

  test('a cancelled run that was graded again is not picked as the base', async () => {
    const { id: subject } = await execute(['--branch', 'topic']);
    await setStatus(subject, 'completed');
    const rerun = await regraded('release', ['cancelled', 'completed']);
    const cancelled = await regraded('release', ['cancelled']);
    expect((await compare(subject, 'release')).base_execution_id).toBe(rerun);
    const latest = executionTrendSchema.parse(await (await get('?limit=1')).json());
    expect(latest.executions.map((run) => run.id)).toStrictEqual([cancelled]);
  }, 60000);

  test('a run of another evaluation in the organization is not found', async () => {
    const project = join(directory, 'malm_git-key', 'second');
    await mkdir(project);
    await writeFile(join(project, 'eval.json'), JSON.stringify({ ...config, name: 'Second' }));
    await writeFile(join(project, 'input.bin'), 'y');
    const setup = await succeed(
      ['eval', 'setup', '--input', 'input.bin'],
      {},
      { project: 'second' },
    );
    const second = resourceIdSchema.parse(setup.data['evaluation_id']);
    const submitted = await succeed(
      ['eval', 'execute', '--evaluation', second],
      {},
      { project: 'second' },
    );
    const id = resourceIdSchema.parse(
      jsonObjectSchema.parse(submitted.data['execution'])['execution_id'],
    );
    await setStatus(id, 'completed');
    const response = await get(`?execution_id=${id}&base_branch=base`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
  }, 60000);

  test('the trend returns a run with the latest finished run on the base branch', async () => {
    const onBranch = async (branch: string, status?: string, key?: string) => {
      const { id } = await execute(['--branch', branch, '--commit', head], {}, key);
      if (status) {
        await setStatus(id, status);
      }
      return id;
    };
    await onBranch('base', 'completed');
    const pullRequest = await onBranch('topic', 'completed');
    // Newer than the pull request's run, and still the base.
    const base = await onBranch('base', 'failed');
    const cancelled = await onBranch('base', 'cancelled');
    const running = await onBranch('base', 'running');
    await onBranch('base', 'completed', 'malm_git-other-key');
    const foreignOnly = await onBranch('only-there', 'completed', 'malm_git-other-key');

    const trend = await compare(pullRequest, 'base');
    expect(trend.base_execution_id).toBe(base);
    expect(trend.executions.map((run) => [run.id, run.commit, run.branch])).toStrictEqual([
      [pullRequest, head, 'topic'],
      [base, head, 'base'],
    ]);
    for (const branch of ['absent', 'only-there']) {
      const alone = await compare(pullRequest, branch);
      expect(alone.base_execution_id).toBeNull();
      expect(alone.executions.map((run) => run.id)).toStrictEqual([pullRequest]);
    }
    // A run is never its own base.
    expect((await compare(base, 'base')).base_execution_id).not.toBe(base);

    const printed = await succeed([
      'eval',
      'trend',
      '--evaluation',
      evaluations.get('malm_git-key') ?? '',
      '--execution',
      pullRequest,
      '--base-branch',
      'base',
    ]);
    expect(printed.data).toStrictEqual(trend);

    // Without the new parameters a cancelled run stays listed.
    const latest = executionTrendSchema.parse(await (await get('?limit=2')).json());
    expect(latest.executions.map((run) => run.id)).toStrictEqual([base, cancelled]);
    expect(latest).not.toHaveProperty('base_execution_id');

    const refusals = [
      [`?execution_id=${running}&base_branch=base`, 409, 'EXECUTION_NOT_FINISHED'],
      [`?execution_id=${foreignOnly}&base_branch=base`, 404, 'NOT_FOUND'],
      [`?execution_id=${org}&base_branch=base`, 404, 'NOT_FOUND'],
      [`?execution_id=${pullRequest}`, 400, 'INVALID_REQUEST'],
      ['?base_branch=base', 400, 'INVALID_REQUEST'],
      [`?execution_id=${pullRequest}&base_branch=base&limit=2`, 400, 'INVALID_REQUEST'],
    ] as const;
    for (const [query, status, code] of refusals) {
      const response = await get(query);
      expect([query, response.status]).toStrictEqual([query, status]);
      expect(await response.json()).toMatchObject({ error: { code } });
    }
    const outsider = await get(
      `?execution_id=${pullRequest}&base_branch=base`,
      'malm_git-other-key',
    );
    expect(outsider.status).toBe(404);
  }, 90000);
});
