import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { randomUUID as uuid } from 'node:crypto';
import {
  jsonObjectSchema,
  sandboxProfile,
  sandboxProviderNames,
  sandboxSettingsSchema,
} from '@malm/contracts';
import { createCli } from '../../cli.ts';
import type * as accountModule from '../account.ts';
import type * as apiClientModule from '../client.ts';

const boundary = vi.hoisted(() => ({
  account: vi.fn<typeof accountModule.loadAccount>(),
  request:
    vi.fn<(...args: Parameters<typeof apiClientModule.requestApiJson>) => Promise<unknown>>(),
}));
vi.mock('../account.ts', async (original) => ({
  ...(await original<typeof accountModule>()),
  loadAccount: boundary.account,
}));
vi.mock('../client.ts', async (original) => ({
  ...(await original<typeof apiClientModule>()),
  requestApiJson: boundary.request,
}));

Object.defineProperty(globalThis, 'MALM_CLI_VERSION', {
  value: '0.0.0-test',
  configurable: true,
});

const origin = 'https://fixture.invalid';
const org = uuid();
const account = {
  origin,
  profile: 'default',
  key: 'fixture-key',
  identity: {
    actor: { kind: 'api-key' as const, id: 'fixture-key-id' },
    organization: { id: org, name: 'Fixture', status: 'active' as const },
  },
};
const malm = `malm --api-origin ${origin} --profile default --org ${org}`;
const settings = (
  provider: string,
  secret: string | null,
  blocker: 'secret_missing' | null = null,
) =>
  sandboxSettingsSchema.parse({
    selection: { provider, secret },
    providers: sandboxProviderNames.map((name) => {
      const { credentials, options, keepsKeyOut, capsLifetime, canFindAndDelete, runLive } =
        sandboxProfile(name);
      return {
        name,
        credentials: credentials.map((credential) => ({
          ...credential,
          shape: credential.shape?.source ?? null,
          required: true,
        })),
        options,
        keepsKeyOut,
        capsLifetime,
        canFindAndDelete,
        runLive,
        ready: name !== 'modal' || blocker === null,
        secret: null,
        blocker: name === 'modal' ? blocker : null,
      };
    }),
    rejected: false,
  });

const collect = (target: string[]) => (chunk: string | Uint8Array) => {
  target.push(String(chunk));
  return true;
};

const run = async (...args: string[]) => {
  const stdout: string[] = [];
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(collect(stdout));
  try {
    await createCli('/unused').parseAsync(['--json', 'sandboxes', ...args], { from: 'user' });
  } finally {
    out.mockRestore();
  }
  const exitCode = process.exitCode;
  process.exitCode = undefined;
  return { result: jsonObjectSchema.parse(JSON.parse(stdout.join(''))), exitCode };
};

beforeEach(() => {
  boundary.account.mockResolvedValue(account);
});

afterEach(() => {
  vi.resetAllMocks();
});

test('list reads the organization sandbox and names the next step', async () => {
  boundary.request.mockResolvedValue(settings('e2b', 'e2b'));
  const { result } = await run('list');
  expect(boundary.request).toHaveBeenCalledWith(
    { origin, key: account.key, path: `/v1/orgs/${org}/sandbox` },
    expect.anything(),
  );
  expect(result).toMatchObject({
    ok: true,
    data: { selection: { provider: 'e2b', secret: 'e2b' } },
  });
  expect(result['next']).toContain(`${malm} sandboxes show <provider>`);
  expect(result['next']).not.toContain('Warning');
});

test('list warns that local Docker shows the model key to the trial', async () => {
  boundary.request.mockResolvedValue(settings('docker', null));
  const { result } = await run('list');
  expect(result['next']).toContain(
    'Warning: The trial, review and analysis agents can read the model key delivered into the docker sandbox',
  );
  expect(result['next']).toContain('provider that keeps the key out');
});

test('use sends the provider and its secret', async () => {
  boundary.request.mockResolvedValue(settings('e2b', 'e2b'));
  const { result } = await run('use', 'e2b', '--secret', 'e2b');
  expect(boundary.request).toHaveBeenCalledWith(
    { origin, key: account.key, path: `/v1/orgs/${org}/sandbox` },
    expect.anything(),
    { method: 'PUT', json: { provider: 'e2b', secret: 'e2b' } },
  );
  expect(result).toMatchObject({
    ok: true,
    data: { selection: { provider: 'e2b', secret: 'e2b' } },
  });
  expect(result['next']).toContain('e2b');
});

test('use sends local Docker without a secret and warns before the run', async () => {
  boundary.request.mockResolvedValue(settings('docker', null));
  const { result } = await run('use', 'docker');
  expect(boundary.request).toHaveBeenCalledWith(
    { origin, key: account.key, path: `/v1/orgs/${org}/sandbox` },
    expect.anything(),
    { method: 'PUT', json: { provider: 'docker' } },
  );
  expect(result).toMatchObject({ ok: true, data: { selection: { provider: 'docker' } } });
  expect(result['next']).toContain(
    'Warning: The trial, review and analysis agents can read the model key delivered into the docker sandbox',
  );
});

test('a --secret value that is not a secret name fails before the request', async () => {
  await expect(run('use', 'e2b', '--secret', 'E2B_API_KEY')).rejects.toMatchObject({
    code: 'SANDBOX_INPUT_INVALID',
  });
  expect(boundary.request).not.toHaveBeenCalled();
});

test('list shows every provider with its readiness', async () => {
  boundary.request.mockResolvedValue(settings('e2b', 'e2b', 'secret_missing'));
  const { result } = await run('list');
  expect(result).toMatchObject({ ok: true });
  expect(JSON.stringify(result)).toContain('modal');
});

test('show prints the credentials, facts and the commands in order', async () => {
  boundary.request.mockResolvedValue(settings('docker', null, 'secret_missing'));
  const { result } = await run('show', 'modal');
  expect(result).toMatchObject({
    ok: true,
    data: {
      name: 'modal',
      blocker: 'secret_missing',
      runLive: null,
      commands: [
        `jq -n '{MODAL_TOKEN_ID: env.MODAL_TOKEN_ID, MODAL_TOKEN_SECRET: env.MODAL_TOKEN_SECRET}' | ${malm} secrets add modal --use sandbox --secret-stdin`,
        `${malm} sandboxes use modal --secret modal`,
      ],
    },
  });
  expect(result['next']).toContain('released, unverified');
});

test('show of an unknown provider fails with the list command', async () => {
  boundary.request.mockResolvedValue(settings('docker', null));
  await expect(run('show', 'nope')).rejects.toMatchObject({ code: 'SANDBOX_PROVIDER_UNKNOWN' });
});

test('use says what is missing and the command that fixes it, before any change', async () => {
  boundary.request.mockResolvedValue(settings('docker', null, 'secret_missing'));
  await expect(run('use', 'modal')).rejects.toMatchObject({
    code: 'SANDBOX_NOT_READY',
    hint: `Run, in order: jq -n '{MODAL_TOKEN_ID: env.MODAL_TOKEN_ID, MODAL_TOKEN_SECRET: env.MODAL_TOKEN_SECRET}' | ${malm} secrets add modal --use sandbox --secret-stdin ; ${malm} sandboxes use modal --secret modal`,
  });
  expect(boundary.request).toHaveBeenCalledTimes(1);
});
