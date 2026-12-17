import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tryParseJson } from '@malm/contracts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { stubCallSchema } from './stub-call.schema.ts';
import { addOpencodeGoPlan } from './commands.ts';
import { savedLoginPath, saveOpencodeGoLogin } from './saved-login.ts';

const access = 'access-token-sentinel';
const refresh = 'refresh-token-sentinel';
const hostSentinel = 'host-login-sentinel';
let root: string;
let home: string;
let record: string;
let before: string[];

/** The stub writes what a sign-in writes, into the folder it was given, and records how it was started. */
const stubSource = `#!${process.execPath}
const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const mode = process.env.STUB_MODE;
const args = process.argv.slice(2);
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(XDG_|OPENCODE_)/.test(name)));
appendFileSync(process.env.STUB_RECORD, JSON.stringify({ args, cwd: process.cwd(), pid: process.pid, env }) + '\\n');
if (args[0] === '--version') {
  console.log(mode === 'v1' ? '1.19.4' : 'opencode v2.2.7');
  process.exit(0);
}
if (mode === 'wait') { setTimeout(() => {}, 60000); return; }
const data = join(process.env.XDG_DATA_HOME, 'opencode');
mkdirSync(data, { recursive: true });
if (mode === 'v1') {
  writeFileSync(join(data, 'auth.json'), JSON.stringify({ 'opencode-go': { type: 'api', key: 'go-key-sentinel' } }));
} else {
  const database = new DatabaseSync(process.env.OPENCODE_DB);
  database.exec('CREATE TABLE credential (id TEXT PRIMARY KEY, integration_id TEXT NOT NULL, value TEXT NOT NULL, active INTEGER, time_created INTEGER NOT NULL)');
  database.prepare('INSERT INTO credential VALUES (?, ?, ?, ?, ?)').run('row', 'opencode', JSON.stringify({ type: 'oauth', methodID: 'device', access: '${access}', refresh: '${refresh}', expires: Date.now() + 120 * 60 * 1000, metadata: { server: 'https://opencode.ai/console', orgID: 'wrk_1' } }), null, 1);
  database.close();
}
if (mode === 'fail') process.exit(1);
`;

const stubbed = (mode: string) => {
  vi.stubEnv('STUB_MODE', mode);
  vi.stubEnv('STUB_RECORD', record);
};

const runs = async () =>
  (await readFile(record, 'utf8').catch(() => ''))
    .split('\n')
    .filter(Boolean)
    .map((line) => stubCallSchema.parse(tryParseJson(line)));

const tmpFolders = async () =>
  (await readdir(tmpdir())).filter((name) => name.startsWith('malm-opencode-'));

const withTerminal = (tty: boolean) => {
  for (const stream of [process.stdin, process.stderr]) {
    Object.defineProperty(stream, 'isTTY', { value: tty, configurable: true });
  }
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'malm-oc-test-'));
  home = join(root, 'home');
  record = join(root, 'record');
  const bin = join(root, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'opencode'), stubSource);
  await chmod(join(bin, 'opencode'), 0o755);
  // The host login a user already has: it must never be read, changed or copied.
  await mkdir(join(home, '.local/share/opencode'), { recursive: true });
  await writeFile(join(home, '.local/share/opencode/auth.json'), hostSentinel);
  vi.stubEnv('HOME', home);
  vi.stubEnv('MALM_HOME', join(root, 'malm'));
  vi.stubEnv('PATH', `${bin}:${process.env['PATH'] ?? ''}`);
  vi.stubEnv('OPENCODE_DB', join(home, 'host.db'));
  vi.stubEnv('OPENCODE_AUTH_CONTENT', hostSentinel);
  before = await tmpFolders();
  withTerminal(true);
});

afterEach(async () => {
  withTerminal(false);
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

test('a 2.x sign-in is saved privately from a temporary folder that is removed, leaving the host login alone', async () => {
  stubbed('v2');
  const login = await addOpencodeGoPlan();
  expect.assert(login.kind === 'sign-in');
  expect(login.expires_at).toBeGreaterThan(Date.now());
  expect(login).toStrictEqual({
    kind: 'sign-in',
    access,
    refresh,
    expires_at: login.expires_at,
    workspace: 'wrk_1',
  });
  const [version, run] = await runs();
  expect.assert(version && run);
  expect(version.args).toStrictEqual(['--version']);
  expect(run.args).toStrictEqual([
    '--standalone',
    'auth',
    'login',
    'opencode',
    '--method',
    'device',
  ]);
  for (const call of [version, run]) {
    const folder = (call.env['XDG_DATA_HOME'] ?? '').replace(/\/data$/u, '');
    expect(folder.startsWith(tmpdir())).toBe(true);
    expect(call.cwd.endsWith(folder.split('/').pop() ?? '')).toBe(true);
    expect(call.env).toStrictEqual({
      ...Object.fromEntries(
        // The stub records only XDG_ and OPENCODE_ names; a runner may set others (XDG_RUNTIME_DIR).
        Object.entries(process.env).filter(([name]) => name.startsWith('XDG_')),
      ),
      XDG_DATA_HOME: join(folder, 'data'),
      XDG_CONFIG_HOME: join(folder, 'config'),
      XDG_STATE_HOME: join(folder, 'state'),
      XDG_CACHE_HOME: join(folder, 'cache'),
      OPENCODE_DB: join(folder, 'data', 'opencode', 'opencode.db'),
      OPENCODE_TEST_HOME: folder,
      OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    });
  }
  await expect(stat(run.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await tmpFolders()).toStrictEqual(before);
  expect((await stat(savedLoginPath())).mode & 0o777).toBe(0o600);
  expect(tryParseJson(await readFile(savedLoginPath(), 'utf8'))).toStrictEqual(login);
  expect(await readFile(join(home, '.local/share/opencode/auth.json'), 'utf8')).toBe(hostSentinel);
  expect(await readFile(savedLoginPath(), 'utf8')).not.toContain(hostSentinel);
});

test('a 1.x sign-in asks for a Go key and saves it as a key', async () => {
  stubbed('v1');
  expect(await addOpencodeGoPlan()).toStrictEqual({ kind: 'key', key: 'go-key-sentinel' });
  expect((await runs())[1]?.args).toStrictEqual(['auth', 'login', '--provider', 'opencode-go']);
  expect(await tmpFolders()).toStrictEqual(before);
});

test('a sign-in that exits non-zero fails even after writing a login, saves nothing and keeps the earlier login', async () => {
  await saveOpencodeGoLogin({ kind: 'key', key: 'earlier-key' });
  stubbed('fail');
  await expect(addOpencodeGoPlan()).rejects.toMatchObject({ code: 'OPENCODE_SIGN_IN_FAILED' });
  expect(tryParseJson(await readFile(savedLoginPath(), 'utf8'))).toStrictEqual({
    kind: 'key',
    key: 'earlier-key',
  });
  expect(await tmpFolders()).toStrictEqual(before);
});

test('without a terminal it fails and never starts OpenCode', async () => {
  stubbed('v2');
  withTerminal(false);
  await expect(addOpencodeGoPlan()).rejects.toMatchObject({ code: 'INTERACTIVE_REQUIRED' });
  expect(await runs()).toStrictEqual([]);
  expect(await tmpFolders()).toStrictEqual(before);
});

test('Ctrl-C during the sign-in stops OpenCode, removes the folder and saves nothing', async () => {
  stubbed('wait');
  const pending = addOpencodeGoPlan();
  const outcome = pending.catch((error: unknown) => error);
  await vi.waitFor(async () => {
    expect(await runs()).toHaveLength(2);
  });
  process.emit('SIGINT');
  expect(await outcome).toMatchObject({ code: 'LOGIN_CANCELLED', exitCode: 130 });
  const run = (await runs())[1];
  expect.assert(run);
  expect(() => process.kill(run.pid, 0)).toThrow();
  expect(await tmpFolders()).toStrictEqual(before);
  await expect(stat(savedLoginPath())).rejects.toMatchObject({ code: 'ENOENT' });
});
