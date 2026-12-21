import { describe, expect, test, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { jsonObjectSchema } from '@malm/contracts';
import { executionListSchema, executionSchema } from '@malm/eval-contracts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { printError } from '../../../apps/cli/src/presentation.ts';
import { createCli } from '../../../apps/cli/src/cli.ts';
import { apiKey, config, id, org, other, otherKey, useActionsSuite } from './actions.fixture.ts';

describe.skipIf(!dbUrl)('execution list through HTTP and PostgreSQL', () => {
  const suite = useActionsSuite();
  const queued = id(20);
  const running = id(21);
  const cancelled = id(22);
  const day = (number: number) => `2026-11-0${String(number)}T00:00:00.000Z`;
  const list = async (query = '') => {
    const response = await suite.get(`/v1/orgs/${org}/executions${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return executionListSchema.parse(response.json());
  };
  const ids = async (query: string) => (await list(query)).items.map((item) => item.id);
  const setup = async () => {
    for (const [number, status] of [
      [20, 'queued'],
      [21, 'running'],
      [22, 'cancelled'],
    ] as const) {
      await suite.insertExecution({
        execution: id(number),
        request: id(number + 100),
        status,
        selectionManifest: number === 20,
      });
      await suite.admin.execute(
        sql`UPDATE malm.executions SET created_at=${day(number - 19)}::timestamptz WHERE id=${id(number)}::uuid`,
      );
    }
    await suite.admin.execute(
      sql`UPDATE malm.executions SET config=jsonb_set(jsonb_set(config,'{agents,trials,0,kind}','"claude"'),'{agents,trials,0,model}','"sonnet"') WHERE id=${running}::uuid`,
    );
    await suite.admin.execute(
      sql`UPDATE malm.executions SET config=jsonb_set(config,'{scenarios,0,id}','"other-scenario"') WHERE id=${cancelled}::uuid`,
    );
  };

  test('a row names the evaluation, its agents and the trial counts', async () => {
    await setup();
    const { items } = await list();
    expect(items.map((item) => item.id)).toStrictEqual([cancelled, running, queued]);
    expect(items.at(-1)).toStrictEqual({
      id: queued,
      evaluation_id: config.evaluation_id,
      status: 'queued',
      visibility: 'private',
      stage: 'trials',
      verdict: null,
      created_at: day(1),
      evaluation_name: config.name,
      evaluation_version: null,
      agents: [{ kind: 'opencode', model: 'deepseek/deepseek-flash' }],
      trials_total: 1,
      trials_done: 0,
      trials_passed: null,
      duration_ms: null,
    });
  });

  let origin: string | undefined;
  const run = async (argv: string[]) => {
    origin ??= await suite.listen();
    vi.stubEnv('MALM_API_ORIGIN', origin);
    vi.stubEnv('MALM_API_KEY', apiKey);
    vi.stubGlobal('MALM_CLI_VERSION', 'fixture');
    const out: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(
      (chunk: string | Uint8Array) => (out.push(String(chunk)), true),
    );
    try {
      await createCli('/unused').parseAsync(['--json', ...argv], { from: 'user' });
    } catch (error) {
      printError(error instanceof Error ? error : new Error('failed'), 'json');
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      process.exitCode = undefined;
    }
    return jsonObjectSchema.parse(JSON.parse(out.join('').trim().split('\n').at(-1) ?? ''));
  };
  const cli = (...argv: string[]) => run(['execution', 'list', ...argv]);

  test('the CLI prints the new summary fields for a filtered execution list', async () => {
    const output = await cli('--status', 'running');
    expect(output['data']).toMatchObject({
      items: [
        {
          id: running,
          status: 'running',
          evaluation_name: config.name,
          agents: [{ kind: 'claude', model: 'sonnet' }],
          trials_total: 1,
        },
      ],
    });
  });

  test('eval list --search prints the evaluation summary fields', async () => {
    const output = await run(['eval', 'list', '--search', config.name.slice(0, 4)]);
    expect(output['data']).toMatchObject({
      items: [{ id: config.evaluation_id, name: config.name, scenario_count: 1 }],
      next_cursor: null,
    });
  });

  test.each([
    { flag: '--created-after', value: '2026-11-02T00:00:00Z' },
    { flag: '--created-after', value: '2026-11-02' },
    { flag: '--created-after', value: '2026-11-02T02:00:00+02:00' },
  ])('the CLI $flag $value filters like the millisecond UTC form', async ({ flag, value }) => {
    const output = await cli(flag, value);
    expect(output['ok']).toBe(true);
    expect(output['data']).toMatchObject({
      items: [{ id: cancelled }, { id: running }],
    });
  });

  test('the CLI refuses a bad time before any request', async () => {
    const output = await cli('--created-after', 'yesterday');
    expect(output['error']).toMatchObject({ code: 'EXECUTION_OPTIONS_INVALID' });
  });

  test.each([
    { query: 'status=running', expected: [running] },
    { query: 'status=queued', expected: [queued] },
    { query: 'agent=claude', expected: [running] },
    { query: 'agent=opencode', expected: [cancelled, queued] },
    { query: 'scenario=other-scenario', expected: [cancelled] },
    { query: `created_after=${day(2)}`, expected: [cancelled, running] },
    { query: `created_before=${day(2)}`, expected: [queued] },
    { query: `created_after=${day(2)}&created_before=${day(3)}`, expected: [running] },
    { query: 'status=queued&agent=claude', expected: [] },
  ])('filter $query returns $expected.length executions', async ({ query, expected }) => {
    expect(await ids(`?${query}`)).toStrictEqual(expected);
  });

  test('a filter pages with the cursor and keeps evaluation_id', async () => {
    const first = await list('?agent=opencode&limit=1');
    expect(first.items.map((item) => item.id)).toStrictEqual([cancelled]);
    expect.assert(first.next_cursor);
    const second = await list(
      `?agent=opencode&limit=1&evaluation_id=${config.evaluation_id}&cursor=${first.next_cursor}`,
    );
    expect(second.items.map((item) => item.id)).toStrictEqual([queued]);
    expect(second.next_cursor).toBeNull();
  });

  test('a bad filter is rejected and another organization sees nothing', async () => {
    expect((await suite.get(`/v1/orgs/${org}/executions?status=bogus`)).statusCode).toBe(400);
    expect((await suite.get(`/v1/orgs/${org}/executions?created_after=yesterday`)).statusCode).toBe(
      400,
    );
    const foreign = await suite.get(`/v1/orgs/${other}/executions`, otherKey);
    expect(executionListSchema.parse(foreign.json())).toStrictEqual({
      items: [],
      next_cursor: null,
    });
  });

  test('the detail response matches the execution schema', async () => {
    const response = await suite.get(`/v1/orgs/${org}/executions/${queued}`);
    expect(response.statusCode, response.body).toBe(200);
    expect(executionSchema.parse(response.json()).id).toBe(queued);
  });

  test('a finished execution whose trial ended unknown counts it as done', async () => {
    const lost = id(23);
    await suite.insertExecution({
      execution: lost,
      request: id(123),
      status: 'completed',
      queuedAttempt: true,
    });
    await suite.admin.execute(
      sql`UPDATE malm.attempts SET status='unknown' WHERE execution_id=${lost}::uuid`,
    );
    const item = (await list()).items.find(({ id: found }) => found === lost);
    expect(item).toMatchObject({ status: 'completed', trials_total: 1, trials_done: 1 });
  });
});
