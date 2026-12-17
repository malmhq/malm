import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readPlanLogins } from '../api-client/evals/submission/execute-plan-secret.ts';
import {
  planLoginFilePath,
  writePlanLoginFile,
} from '../api-client/evals/submission/plan-secret.ts';
import { opencodeGoLoginMinimumLifetimeMs, readOpencodeGoLogin } from './login.ts';

const now = Date.parse('2026-12-17T10:00:00Z');
const minute = 60 * 1000;
const refresh = 'refresh-token-sentinel';
let data: string;

beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'malm-opencode-data-'));
  vi.stubEnv('XDG_DATA_HOME', data);
  vi.stubEnv('OPENCODE_DB', '');
  vi.stubEnv('MALM_HOME', join(data, 'malm'));
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(data, { recursive: true, force: true });
});

const opencodeDirectory = () => join(data, 'opencode');

const credentialDatabase = async (
  rows: { integration: string; value: object; active?: number | null }[],
) => {
  await mkdir(opencodeDirectory(), { recursive: true });
  const database = new DatabaseSync(join(opencodeDirectory(), 'opencode.db'));
  database.exec(
    'CREATE TABLE credential (id TEXT PRIMARY KEY, integration_id TEXT NOT NULL, value TEXT NOT NULL, active INTEGER, time_created INTEGER NOT NULL)',
  );
  rows.forEach((row, index) => {
    database
      .prepare('INSERT INTO credential VALUES (?, ?, ?, ?, ?)')
      .run(
        `row-${String(index)}`,
        row.integration,
        JSON.stringify(row.value),
        row.active ?? null,
        index,
      );
  });
  database.close();
};

const oauth = (expires: number, extra: object = {}) => ({
  type: 'oauth',
  methodID: 'device',
  access: 'access-token-sentinel',
  refresh,
  expires,
  ...extra,
});

const consoleDatabase = async (url: string, expiry: number | null, org?: string) => {
  await mkdir(opencodeDirectory(), { recursive: true });
  const database = new DatabaseSync(join(opencodeDirectory(), 'opencode.db'));
  database.exec(
    `CREATE TABLE account (id TEXT PRIMARY KEY, access_token TEXT, refresh_token TEXT, token_expiry INTEGER, url TEXT); CREATE TABLE account_state (id INTEGER PRIMARY KEY, active_account_id TEXT${org === undefined ? '' : ', active_org_id TEXT'})`,
  );
  database
    .prepare('INSERT INTO account VALUES (?, ?, ?, ?, ?)')
    .run('acct', 'console-token-sentinel', refresh, expiry, url);
  if (org === undefined) {
    database.prepare('INSERT INTO account_state VALUES (1, ?)').run('acct');
  } else {
    database.prepare('INSERT INTO account_state VALUES (1, ?, ?)').run('acct', org);
  }
  database.close();
};

test('a sign-in with enough lifetime yields its access token only', async () => {
  await credentialDatabase([
    { integration: 'opencode', value: oauth(now + opencodeGoLoginMinimumLifetimeMs + minute) },
  ]);
  const login = await readOpencodeGoLogin(now);
  expect(login).toBe('access-token-sentinel');
  expect(login).not.toContain(refresh);
});

test('the staged login file holds the bare access token and never the refresh token', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now });
  await credentialDatabase([{ integration: 'opencode', value: oauth(now + 60 * minute) }]);
  const [staged] = await readPlanLogins(['opencode-go-plan']);
  await writePlanLoginFile('opencode-go-plan', 'execution', staged?.content ?? '');
  const file = await readFile(planLoginFilePath('opencode-go-plan', 'execution'), 'utf8');
  expect(file).toBe('access-token-sentinel');
  expect(file).not.toContain(refresh);
});

test('a Go key row alone is used as is, with no expiry check', async () => {
  await credentialDatabase([
    { integration: 'opencode-go', value: { type: 'key', key: 'go-key-sentinel' } },
  ]);
  expect(await readOpencodeGoLogin(now)).toBe('go-key-sentinel');
});

test('a sign-in wins over a leftover auth.json key', async () => {
  await credentialDatabase([{ integration: 'opencode', value: oauth(now + 60 * minute) }]);
  await writeFile(
    join(opencodeDirectory(), 'auth.json'),
    JSON.stringify({ 'opencode-go': { type: 'api', key: 'auth-json-key-sentinel' } }),
  );
  expect(await readOpencodeGoLogin(now)).toBe('access-token-sentinel');
});

test('a sign-in wins over an old Go key row', async () => {
  await credentialDatabase([
    { integration: 'opencode-go', value: { type: 'key', key: 'go-key-sentinel' } },
    { integration: 'opencode', value: oauth(now + 60 * minute) },
  ]);
  expect(await readOpencodeGoLogin(now)).toBe('access-token-sentinel');
});

test('an empty XDG_DATA_HOME acts as unset', async () => {
  vi.stubEnv('XDG_DATA_HOME', '');
  vi.stubEnv('HOME', data);
  await mkdir(join(data, '.local', 'share', 'opencode'), { recursive: true });
  await writeFile(
    join(data, '.local', 'share', 'opencode', 'auth.json'),
    JSON.stringify({ 'opencode-go': { type: 'api', key: 'home-key-sentinel' } }),
  );
  expect(await readOpencodeGoLogin(now)).toBe('home-key-sentinel');
});

test('an external credential is skipped', async () => {
  await credentialDatabase([
    { integration: 'opencode-go', value: { type: 'external' } },
    { integration: 'opencode', value: oauth(now + 60 * minute) },
  ]);
  expect(await readOpencodeGoLogin(now)).toBe('access-token-sentinel');
});

test('the active row wins over a newer inactive one', async () => {
  await credentialDatabase([
    {
      integration: 'opencode',
      value: { ...oauth(now + 60 * minute), access: 'active' },
      active: 1,
    },
    { integration: 'opencode', value: { ...oauth(now + 60 * minute), access: 'newer' }, active: 0 },
  ]);
  expect(await readOpencodeGoLogin(now)).toBe('active');
});

test('a database with no OpenCode row reads as no login', async () => {
  await credentialDatabase([]);
  await expect(readOpencodeGoLogin(now)).rejects.toMatchObject({
    code: 'OPENCODE_GO_PLAN_LOGIN_MISSING',
  });
});

test('no OpenCode data at all reads as no login', async () => {
  await expect(readOpencodeGoLogin(now)).rejects.toMatchObject({
    code: 'OPENCODE_GO_PLAN_LOGIN_MISSING',
  });
});

test('a sign-in that expires within 30 minutes is refused with its expiry', async () => {
  const expires = now + 29 * minute;
  await credentialDatabase([{ integration: 'opencode', value: oauth(expires) }]);
  await expect(readOpencodeGoLogin(now)).rejects.toMatchObject({
    code: 'OPENCODE_GO_PLAN_LOGIN_STALE',
    details: { expires_at: new Date(expires).toISOString() },
  });
});

test('a sign-in whose issuer gave no lifetime is accepted', async () => {
  await credentialDatabase([{ integration: 'opencode', value: oauth(0) }]);
  expect(await readOpencodeGoLogin(now)).toBe('access-token-sentinel');
});

test('a 1.x auth.json Go key is read', async () => {
  await mkdir(opencodeDirectory(), { recursive: true });
  await writeFile(
    join(opencodeDirectory(), 'auth.json'),
    JSON.stringify({ 'opencode-go': { type: 'api', key: 'auth-json-key-sentinel' } }),
  );
  expect(await readOpencodeGoLogin(now)).toBe('auth-json-key-sentinel');
});

test('a 1.x Console login is read from the active account', async () => {
  await consoleDatabase('https://console.opencode.ai', now + 60 * minute);
  const login = await readOpencodeGoLogin(now);
  expect(login).toBe('console-token-sentinel');
  expect(login).not.toContain(refresh);
});

test('a login for a server other than opencode.ai is not used', async () => {
  await consoleDatabase('https://opencode.ai.evil.example', now + 60 * minute);
  const read = readOpencodeGoLogin(now);
  await expect(read).rejects.toMatchObject({ code: 'OPENCODE_GO_PLAN_LOGIN_MISSING' });
  await expect(read).rejects.toThrow('opencode.ai.evil.example');
});

test('a 2.x sign-in recorded for another server is not used', async () => {
  await credentialDatabase([
    {
      integration: 'opencode',
      value: oauth(now + 60 * minute, { metadata: { server: 'http://opencode.ai' } }),
    },
  ]);
  await expect(readOpencodeGoLogin(now)).rejects.toMatchObject({
    code: 'OPENCODE_GO_PLAN_LOGIN_MISSING',
  });
});

test('an unreadable database surfaces instead of reading as no login, without a credential', async () => {
  await mkdir(opencodeDirectory(), { recursive: true });
  await writeFile(join(opencodeDirectory(), 'opencode.db'), 'not a database '.repeat(100));
  const error = await readOpencodeGoLogin(now).catch((caught: unknown) => caught);
  expect(error).toMatchObject({ code: 'AI_PROVIDER_SECRET_FAILED' });
  expect(JSON.stringify(error)).not.toContain(refresh);
});

test('OPENCODE_DB names the database', async () => {
  await credentialDatabase([{ integration: 'opencode', value: oauth(now + 60 * minute) }]);
  await rename(join(opencodeDirectory(), 'opencode.db'), join(opencodeDirectory(), 'other.db'));
  await expect(readOpencodeGoLogin(now)).rejects.toMatchObject({
    code: 'OPENCODE_GO_PLAN_LOGIN_MISSING',
  });
  vi.stubEnv('OPENCODE_DB', 'other.db');
  expect(await readOpencodeGoLogin(now)).toBe('access-token-sentinel');
});

test('an active stale sign-in is refused, not skipped for an older fresh one', async () => {
  await credentialDatabase([
    { integration: 'opencode', value: { ...oauth(now + 60 * minute), access: 'fresh' }, active: 0 },
    {
      integration: 'opencode',
      value: { ...oauth(now + 5 * minute), access: 'stale' },
      active: 1,
    },
  ]);
  await expect(readOpencodeGoLogin(now)).rejects.toMatchObject({
    code: 'OPENCODE_GO_PLAN_LOGIN_STALE',
  });
});

test('an unreadable auth.json is named, not the database', async () => {
  await mkdir(join(opencodeDirectory(), 'auth.json'), { recursive: true });
  const error = await readOpencodeGoLogin(now).catch((caught: unknown) => caught);
  expect(error).toMatchObject({
    code: 'AI_PROVIDER_SECRET_FAILED',
    details: { path: join(opencodeDirectory(), 'auth.json') },
  });
});

test('a sign-in with a workspace stages the token on line 1 and the workspace on line 2', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now });
  await credentialDatabase([
    {
      integration: 'opencode',
      value: oauth(now + 60 * minute, { metadata: { orgID: 'wrk_workspace-sentinel' } }),
    },
  ]);
  expect(await readOpencodeGoLogin(now)).toBe('access-token-sentinel\nwrk_workspace-sentinel');
  const [staged] = await readPlanLogins(['opencode-go-plan']);
  await writePlanLoginFile('opencode-go-plan', 'execution', staged?.content ?? '');
  const file = await readFile(planLoginFilePath('opencode-go-plan', 'execution'), 'utf8');
  expect(file).toBe('access-token-sentinel\nwrk_workspace-sentinel');
  expect(file).not.toContain(refresh);
});

test('a Go key row keeps its workspace', async () => {
  await credentialDatabase([
    {
      integration: 'opencode-go',
      value: { type: 'key', key: 'go-key-sentinel', metadata: { orgID: 'wrk_key-workspace' } },
    },
  ]);
  expect(await readOpencodeGoLogin(now)).toBe('go-key-sentinel\nwrk_key-workspace');
});

test('a Go key row for another server is not used', async () => {
  await credentialDatabase([
    {
      integration: 'opencode-go',
      value: { type: 'key', key: 'go-key-sentinel', metadata: { server: 'https://evil.example' } },
    },
  ]);
  await expect(readOpencodeGoLogin(now)).rejects.toMatchObject({
    code: 'OPENCODE_GO_PLAN_LOGIN_MISSING',
  });
});

test('a 1.x Console login stages the active organisation as its workspace', async () => {
  await consoleDatabase('https://console.opencode.ai', now + 60 * minute, 'org-active');
  expect(await readOpencodeGoLogin(now)).toBe('console-token-sentinel\norg-active');
});

test('a credential or workspace with whitespace or a control character is unreadable', async () => {
  for (const [access, orgID] of [
    ['access token', 'wrk_workspace'],
    ['access-token', 'wrk_a\nforged-line'],
    ['access-token', 'wrk_a\u001bb'],
  ] as const) {
    await rm(join(opencodeDirectory(), 'opencode.db'), { force: true });
    await credentialDatabase([
      {
        integration: 'opencode',
        value: oauth(now + 60 * minute, { access, metadata: { orgID } }),
      },
    ]);
    const error = await readOpencodeGoLogin(now).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'AI_PROVIDER_SECRET_FAILED' });
    expect(JSON.stringify(error)).not.toContain(access);
    expect(JSON.stringify(error)).not.toContain('forged-line');
  }
});
