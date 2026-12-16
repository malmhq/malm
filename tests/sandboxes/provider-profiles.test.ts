import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  jsonObjectSchema,
  sandboxProfile,
  sandboxProfiles,
  sandboxProviderNames,
  sandboxSettingsSchema,
} from '@malm/contracts';
import { createCli } from '../../apps/cli/src/cli.ts';
import { openDatabase } from '../../apps/api/src/database/connection.ts';
import { sandboxSettings } from '../../apps/api/src/sandboxes/service.ts';
import { secretCipher } from '../../apps/api/src/secrets/encryption.ts';
import type * as apiClientModule from '../../apps/cli/src/api-client/client.ts';
import type * as accountModule from '../../apps/cli/src/api-client/account.ts';

const boundary = vi.hoisted(() => ({
  account: vi.fn<typeof accountModule.loadAccount>(),
  request:
    vi.fn<(...args: Parameters<typeof apiClientModule.requestApiJson>) => Promise<unknown>>(),
}));
vi.mock('../../apps/cli/src/api-client/account.ts', async (original) => ({
  ...(await original<typeof accountModule>()),
  loadAccount: boundary.account,
}));
vi.mock('../../apps/cli/src/api-client/client.ts', async (original) => ({
  ...(await original<typeof apiClientModule>()),
  requestApiJson: boundary.request,
}));
Object.defineProperty(globalThis, 'MALM_CLI_VERSION', { value: '0.0.0-test', configurable: true });

const org = '00000000-0000-4000-8000-000000000002';
const docs = 'docs/site';
const cipher = secretCipher({ active: 'k', keys: { k: 'a'.repeat(64) } });

beforeEach(() => {
  boundary.account.mockResolvedValue({
    origin: 'https://fixture.invalid',
    profile: 'default',
    key: 'fixture-key',
    identity: {
      actor: { kind: 'api-key', id: 'fixture-key-id' },
      organization: { id: org, name: 'Fixture', status: 'active' },
    },
  });
});
afterEach(() => vi.resetAllMocks());

const navigation = readFileSync(`${docs}/docs.json`, 'utf8');
const llms = readFileSync(`${docs}/llms.txt`, 'utf8');

/** The API's answer for an organization with no selection and no secrets. */
const settings = async () => {
  const db = openDatabase('postgresql://fixture@127.0.0.1:1/malm');
  // The pool never connects: every query answers with no rows.
  const query: unknown = () => Promise.resolve({ rows: [] });
  Object.assign(db.$client, { query });
  return sandboxSettingsSchema.parse(await sandboxSettings(db, org, cipher));
};

const run = async (...args: string[]) => {
  const stdout: string[] = [];
  const out = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout.push(String(chunk));
    return true;
  });
  try {
    await createCli('/unused').parseAsync(['--json', 'sandboxes', ...args], { from: 'user' });
  } finally {
    out.mockRestore();
  }
  process.exitCode = undefined;
  return jsonObjectSchema.parse(JSON.parse(stdout.join('')));
};

test('the table has exactly the declared providers', () => {
  expect(Object.keys(sandboxProfiles)).toStrictEqual([...sandboxProviderNames]);
});

test.each(sandboxProviderNames)('%s: the profile is complete', (name) => {
  const profile = sandboxProfile(name);
  expect(profile.name).toBe(name);
  expect(profile.environment.trim()).not.toBe('');
  expect(profile.options.secretNameMax).toBeGreaterThan(0);
  expect(profile.local || profile.credentials.length > 0).toBe(true);
  for (const fact of [
    profile.keepsKeyOut,
    profile.capsLifetime,
    profile.canFindAndDelete,
    profile.local,
  ]) {
    expect(typeof fact).toBe('boolean');
  }
  expect(profile.runLive === null || profile.runLive.trim() !== '').toBe(true);
  for (const credential of profile.credentials) {
    expect(credential.name).toMatch(/^[A-Z][A-Z0-9_]*$/u);
    expect(credential.description.trim()).not.toBe('');
    expect(credential.createAt.trim()).not.toBe('');
    expect(credential.shape === null || credential.shape instanceof RegExp).toBe(true);
  }
});

test.each(sandboxProviderNames)('%s: GET /sandboxes returns the profile', async (name) => {
  const { credentials, options, keepsKeyOut, capsLifetime, canFindAndDelete, runLive } =
    sandboxProfile(name);
  expect((await settings()).providers.find((provider) => provider.name === name)).toMatchObject({
    name,
    options,
    keepsKeyOut,
    capsLifetime,
    canFindAndDelete,
    runLive,
    credentials: credentials.map((credential) => ({
      ...credential,
      shape: credential.shape?.source ?? null,
      required: true,
    })),
  });
});

test.each(sandboxProviderNames)('%s: show prints each variable and the commands', async (name) => {
  boundary.request.mockResolvedValue(await settings());
  const result = await run('show', name);
  const { credentials } = sandboxProfile(name);
  const printed = JSON.stringify(result['data']);
  const commands = printed.slice(printed.indexOf('"commands"'));
  // The last command chooses the provider; any before it create the secret from the variables.
  expect(commands).toContain(`malm sandboxes use ${name}`);
  for (const credential of credentials) {
    expect(printed).toContain(credential.name);
    expect(commands).toContain(credential.name);
    expect(commands.indexOf('malm secrets add')).toBeLessThan(
      commands.indexOf('malm sandboxes use'),
    );
  }
  expect(JSON.stringify(result['next'])).toContain('Run, in order');
});

test.each(sandboxProviderNames)('%s: the docs page exists and is reachable', (name) => {
  const page = `reference/sandbox-providers/${name}`;
  const source = readFileSync(`${docs}/${page}.mdx`, 'utf8');
  for (const credential of sandboxProfile(name).credentials) {
    expect(source).toContain(credential.name);
  }
  expect(navigation, `Add ${page} to docs/site/docs.json`).toContain(`"${page}"`);
  expect(llms, 'Run: node --experimental-strip-types tests/docs/llms-txt.ts --write').toContain(
    `/${page}.md)`,
  );
});
