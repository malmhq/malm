import { beforeEach, expect, test, vi } from 'vitest';
import type * as accountModule from '../account.ts';
import type * as clientModule from '../sandboxes/client.ts';
import { sandboxWarnings } from './execute-command.ts';

const boundary = vi.hoisted(() => ({
  account: vi.fn<typeof accountModule.loadAccount>(),
  list: vi.fn<typeof clientModule.listSandboxes>(),
}));
vi.mock('../account.ts', async (original) => ({
  ...(await original<typeof accountModule>()),
  loadAccount: boundary.account,
}));
vi.mock('../sandboxes/client.ts', async (original) => ({
  ...(await original<typeof clientModule>()),
  listSandboxes: boundary.list,
}));

const options = { profile: 'default', allowLoopbackHttp: false };
const select = (provider: 'docker' | 'e2b' | 'modal') =>
  boundary.list.mockResolvedValue({
    selection: { provider, secret: provider === 'e2b' ? 'e2b' : null },
    providers: [],
    rejected: false,
  });

beforeEach(() => {
  vi.resetAllMocks();
});

test('a plan login on E2B warns, naming the login and the sandbox', async () => {
  select('e2b');
  expect(await sandboxWarnings(options, ['claude-plan'], false)).toStrictEqual([
    "The agent can read the Claude plan login delivered to the e2b sandbox. Run evaluations of code you do not trust on an API key, which a sandbox with a header proxy keeps out of the agent's reach.",
  ]);
});

test('an API key on E2B goes through the proxy, so nothing is delivered and nothing warns', async () => {
  select('e2b');
  expect(await sandboxWarnings(options, [], true)).toStrictEqual([]);
});

test('a plan login and an API key on local Docker both warn', async () => {
  select('docker');
  const warnings = await sandboxWarnings(options, ['chatgpt-plan'], true);
  expect(warnings).toHaveLength(2);
  expect(warnings[0]).toContain(
    'The trial, review and analysis agents can read the model key delivered into the docker sandbox',
  );
  expect(warnings[1]).toContain('ChatGPT plan login delivered to the docker sandbox');
});

test('an OpenCode Go plan login in a sandbox warns, naming the login', async () => {
  select('e2b');
  expect(await sandboxWarnings(options, ['opencode-go-plan'], false)).toStrictEqual([
    "The agent can read the OpenCode Go plan login delivered to the e2b sandbox. Run evaluations of code you do not trust on an API key, which a sandbox with a header proxy keeps out of the agent's reach.",
  ]);
});

test('a provider with no fact true warns about the key, a leftover sandbox and its lifetime', async () => {
  select('modal');
  const warnings = await sandboxWarnings(options, [], true);
  expect(warnings).toHaveLength(3);
  expect(warnings[0]).toContain('delivered into the modal sandbox');
  expect(warnings[1]).toContain('"released, unverified"');
  expect(warnings[2]).toContain("cannot cap a modal sandbox's lifetime");
});
