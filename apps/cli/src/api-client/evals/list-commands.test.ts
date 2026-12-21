import { jsonObjectSchema } from '@malm/contracts';
import { beforeEach, expect, test, vi } from 'vitest';
import type * as Account from '../account.ts';
import type * as Client from '../client.ts';
import { createCli } from '../../cli.ts';
import { printError } from '../../presentation.ts';

const api = vi.hoisted(() => ({
  read: vi.fn<(request: { path: string }) => unknown>(),
  request: vi.fn<(request: { path: string }) => unknown>(),
  account: vi.fn(),
}));
vi.mock('../account.ts', async (original) => ({
  ...(await original<typeof Account>()),
  loadAccount: api.account,
}));
vi.mock('../client.ts', async (original) => ({
  ...(await original<typeof Client>()),
  readApiJson: api.read,
  requestApiJson: api.request,
}));

const org = '10000000-0000-4000-8000-000000000001';
const evaluationId = '10000000-0000-4000-8000-000000000002';
const executionId = '10000000-0000-4000-8000-000000000003';
const evaluation = {
  id: evaluationId,
  org_id: org,
  name: 'Checkout flow',
  revision: 3,
  created_by: { kind: 'api-key', id: 'key' },
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-02T10:00:00.000Z',
  scenario_count: 4,
  agents: [{ kind: 'claude', model: 'sonnet' }],
  last_execution_status: 'completed',
  last_executed_at: '2026-12-03T10:00:00.000Z',
};
const execution = {
  id: executionId,
  evaluation_id: evaluationId,
  status: 'completed',
  visibility: 'private',
  stage: 'done',
  verdict: 'passed',
  created_at: '2026-12-03T10:00:00.000Z',
  evaluation_name: 'Checkout flow',
  evaluation_version: '1.2.0',
  agents: [{ kind: 'claude', model: 'sonnet' }],
  trials_total: 4,
  trials_done: 4,
  trials_passed: 3,
  duration_ms: 90_000,
};
const cursor = (item: typeof execution) =>
  Buffer.from(JSON.stringify({ created_at: item.created_at, id: item.id })).toString('base64url');

const run = async (argv: string[], json = true) => {
  const out: string[] = [];
  const spy = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk: string | Uint8Array) => (out.push(String(chunk)), true));
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const tty = { value: !json, configurable: true };
  Object.defineProperty(process.stdout, 'isTTY', tty);
  Object.defineProperty(process.stdin, 'isTTY', tty);
  try {
    await createCli('/unused').parseAsync([...(json ? ['--json'] : []), ...argv], { from: 'user' });
  } catch (error) {
    printError(error instanceof Error ? error : new Error('failed'), 'json');
  } finally {
    spy.mockRestore();
    vi.restoreAllMocks();
    Object.defineProperty(process.stdout, 'isTTY', { value: undefined, configurable: true });
    Object.defineProperty(process.stdin, 'isTTY', { value: undefined, configurable: true });
  }
  process.exitCode = undefined;
  return out.join('');
};
const parse = (output: string) => jsonObjectSchema.parse(JSON.parse(output));
const query = (call: 'read' | 'request') =>
  Object.fromEntries(new URL(`https://x${api[call].mock.calls[0]?.[0].path ?? ''}`).searchParams);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('MALM_CLI_VERSION', 'fixture');
  api.account.mockResolvedValue({
    origin: 'https://api.malmhq.com',
    profile: 'default',
    key: 'malm_fixture_key',
    identity: { actor: { kind: 'api-key', id: 'key' }, organization: { id: org } },
  });
});

test('eval list prints the summary fields and passes the API rows through --json', async () => {
  api.read.mockResolvedValue({ items: [evaluation], next_cursor: null });
  const human = await run(['eval', 'list'], false);
  expect(human).toContain(
    'Checkout flow · revision 3 · 4 scenarios · claude sonnet · last run completed 2026-12-03T10:00:00.000Z',
  );
  api.read.mockResolvedValue({ items: [evaluation], next_cursor: null });
  expect(parse(await run(['eval', 'list']))).toStrictEqual({
    schema_version: '2.0.0',
    ok: true,
    data: { items: [evaluation], next_cursor: null },
    next: 'Run malm eval show --evaluation <id> to read one evaluation.',
  });
});

test('eval list --search reaches the request as q', async () => {
  api.read.mockResolvedValue({ items: [], next_cursor: null });
  await run(['eval', 'list', '--search', 'checkout']);
  expect(query('read')).toStrictEqual({ limit: '25', q: 'checkout' });
});

test('eval list refuses an over-long search before a request', async () => {
  const output = parse(await run(['eval', 'list', '--search', 'x'.repeat(121)]));
  expect(output['error']).toMatchObject({ code: 'LIST_OPTIONS_INVALID' });
  expect(api.read).not.toHaveBeenCalled();
});

test('execution list prints the summary fields and passes the API rows through --json', async () => {
  api.request.mockResolvedValue({ items: [execution], next_cursor: null });
  const human = await run(['execution', 'list'], false);
  expect(human).toContain(
    'completed · done · passed · private · Checkout flow 1.2.0 · claude sonnet · 4/4 trials done, 3 passed · 90s',
  );
  api.request.mockResolvedValue({ items: [execution], next_cursor: null });
  expect(parse(await run(['execution', 'list']))).toStrictEqual({
    schema_version: '2.0.0',
    ok: true,
    data: { items: [execution], next_cursor: null, limit: 25 },
    next: 'Run malm execution show <execution-id> to read one execution.',
  });
});

test.each([
  [['--status', 'failed'], { status: 'failed' }],
  [['--agent', 'claude'], { agent: 'claude' }],
  [['--scenario', 'checkout'], { scenario: 'checkout' }],
  [['--created-after', '2026-12-01T00:00:00.000Z'], { created_after: '2026-12-01T00:00:00.000Z' }],
  [
    ['--created-before', '2026-12-05T00:00:00.000Z'],
    { created_before: '2026-12-05T00:00:00.000Z' },
  ],
  [['--created-after', '2026-12-01T00:00:00Z'], { created_after: '2026-12-01T00:00:00.000Z' }],
  [['--created-after', '2026-12-01'], { created_after: '2026-12-01T00:00:00.000Z' }],
  [
    ['--created-before', '2026-12-05T10:00:00+02:00'],
    { created_before: '2026-12-05T08:00:00.000Z' },
  ],
])('execution list %j reaches the request query', async (flags, expected) => {
  api.request.mockResolvedValue({ items: [], next_cursor: null });
  await run(['execution', 'list', ...flags]);
  expect(query('request')).toStrictEqual({ limit: '25', ...expected });
});

test('execution list keeps its filters in the continuation command', async () => {
  const items = [execution];
  api.request.mockResolvedValue({ items, next_cursor: cursor(execution) });
  const output = parse(await run(['execution', 'list', '--limit', '1', '--status', 'completed']));
  expect(output['next']).toBe(
    `malm execution list --status completed --limit 1 --cursor ${cursor(execution)}`,
  );
});

test('execution list refuses a bad status or time before a request', async () => {
  for (const flags of [
    ['--status', 'nope'],
    ['--created-after', 'yesterday'],
  ]) {
    const output = parse(await run(['execution', 'list', ...flags]));
    expect(output['error']).toMatchObject({ code: 'EXECUTION_OPTIONS_INVALID' });
  }
  expect(api.request).not.toHaveBeenCalled();
});
