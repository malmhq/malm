import { setTimeout } from 'node:timers/promises';
import { describe, expect, test, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { jsonObjectSchema } from '@malm/contracts';
import {
  executionListQuerySchema,
  executionListSchema,
  executionSchema,
} from '@malm/eval-contracts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { printError } from '../../../apps/cli/src/presentation.ts';
import { listExecutions } from '../../../apps/api/src/evals/executions/history/list.ts';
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
      sql`UPDATE malm.executions SET config=jsonb_set(jsonb_set(jsonb_set(config,'{agents,trials,0,harness}','"claude"'),'{agents,trials,0,model}','"anthropic/sonnet"'),'{agents,trials,0,host}','"anthropic"') WHERE id=${running}::uuid`,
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
      mark: 'queued',
      created_at: day(1),
      evaluation_name: config.name,
      product_version: null,
      commit: null,
      branch: null,
      agents: [{ harness: 'opencode', model: 'deepseek/deepseek-flash', host: 'deepseek' }],
      trials_total: 1,
      trials_done: 0,
      trials_passed: null,
      p50_duration_ms: null,
    });
  });

  // One query at a time costs a database round trip per query per row; a page must not wait in turn.
  test('a page reads its rows together over one connection', async () => {
    expect(suite.admin.$client.options).toMatchObject({ pipeline: true });
    let inFlight = 0;
    let most = 0;
    await suite.admin.transaction((client) => {
      const run = client.execute.bind(client);
      Object.defineProperty(client, 'execute', {
        value: async (query: Parameters<typeof run>[0]) => {
          most = Math.max(most, ++inFlight);
          try {
            return await run(query);
          } finally {
            inFlight--;
          }
        },
      });
      return listExecutions(client, org, executionListQuerySchema.parse({}));
    });
    // Three rows, each with its status and duration reads.
    expect(most).toBeGreaterThanOrEqual(12);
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
          agents: [{ harness: 'claude', model: 'anthropic/sonnet', host: 'anthropic' }],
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
    expect(executionSchema.parse(response.json())).toMatchObject({ id: queued, mark: 'queued' });
  });

  /** A completed execution with one trial per verdict, each with its duration in seconds. */
  const graded = async (number: number, trials: [verdict: string, seconds: number | null][]) => {
    const execution = id(number);
    await suite.insertExecution({
      execution,
      request: id(number + 100),
      status: 'completed',
      queuedAttempt: true,
    });
    await suite.admin.execute(
      sql`UPDATE malm.executions SET created_at=${day(number - 30)}::timestamptz WHERE id=${execution}::uuid`,
    );
    for (const [index, [verdict, seconds]] of trials.entries()) {
      const trial = `t-0-scenario-${String(index)}`;
      if (index > 0) {
        await suite.admin.execute(sql`INSERT INTO malm.attempts
          SELECT (jsonb_populate_record(a,jsonb_build_object('trial_id',${trial}::text))).*
          FROM malm.attempts a WHERE a.execution_id=${execution}::uuid LIMIT 1`);
      }
      await suite.admin.execute(sql`UPDATE malm.attempts SET
          trial_id=CASE WHEN ${index}=0 THEN ${trial}::text ELSE trial_id END,
          status='completed',checkpoint=jsonb_build_object('sha256',repeat('b',64),'bytes',1),
          capture=jsonb_build_object('outcome',jsonb_build_object('manifest_sha256',repeat('b',64),
            'trial_id',${trial}::text,'attempt',1,'grade_sha256',repeat('a',64),'verdict',${verdict}::text)),
          released_at=now(),facts=jsonb_build_object('duration_ms',${seconds}::float8*1000)
        WHERE execution_id=${execution}::uuid
          AND (trial_id=${trial} OR (${index}=0 AND trial_id NOT LIKE 't-0-scenario-%'))`);
    }
    return execution;
  };

  test('passRate filters on passed out of all trials before the page limit', async () => {
    const four = await graded(31, [
      ['passed', 10],
      ['passed', 20],
      ['passed', 40],
      ['passed', null],
      ['failed', null],
    ]);
    const none = await graded(32, [['failed', 7]]);
    const all = await graded(33, [['passed', null]]);
    const open = await graded(34, [['failed', 1]]);
    await suite.admin.execute(
      sql`UPDATE malm.executions SET status='running' WHERE id=${open}::uuid`,
    );
    // The cancelled run has a verdict and no passed trial, so it counts.
    expect(await ids('?passRate=<0.8')).toStrictEqual([cancelled, none]);
    expect(await ids('?passRate=<=0.8')).toStrictEqual([cancelled, none, four]);
    expect(await ids('?passRate=>0.8')).toStrictEqual([all]);
    expect(await ids('?passRate=>=0.8')).toStrictEqual([all, four]);
    const first = await list('?passRate=<=0.8&limit=2');
    expect.assert(first.next_cursor);
    const second = await list(`?passRate=<=0.8&limit=2&cursor=${first.next_cursor}`);
    expect(second.items.map((item) => item.id)).toStrictEqual([four]);
    expect(second.next_cursor).toBeNull();
    const items = (await list()).items.filter(({ id: found }) =>
      [four, none, all, open].includes(found),
    );
    expect(items.map((item) => [item.id, item.trials_passed, item.p50_duration_ms])).toStrictEqual([
      [open, null, 1000],
      [all, 1, null],
      [none, 0, 7000],
      [four, 4, 20_000],
    ]);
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

  test('a watch of an unknown run waits until its analysis has ended', async () => {
    await suite.insertExecution({ execution: id(97), request: id(197), status: 'unknown' });
    await suite.admin.execute(
      sql`INSERT INTO malm.analyses(org_id,execution_id,request_id,request_sha256,source,reviewer_index,reviewer_agent,status)
        VALUES (${org}::uuid,${id(97)}::uuid,${id(197)}::uuid,${'a'.repeat(64)},${'{"kind":"baseline"}'}::jsonb,0,${'{}'}::jsonb,'running')`,
    );
    const ends = setTimeout(3_000).then(() =>
      suite.admin.execute(
        sql`UPDATE malm.analyses SET status='completed' WHERE execution_id=${id(97)}::uuid`,
      ),
    );
    const output = await run([
      ...['execution', 'show', id(97), '--watch'],
      ...['--interval', '1', '--timeout', '30'],
    ]);
    await ends;
    expect(output['data']).toMatchObject({
      execution: { status: 'unknown', stage: 'done' },
      observation: { reason: 'unknown' },
    });
  });
});
