import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readChatgptLogin } from './login.ts';

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'malm-codex-home-'));
  vi.stubEnv('CODEX_HOME', home);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

test('no Codex login is reported as missing', async () => {
  await expect(readChatgptLogin()).rejects.toMatchObject({ code: 'CHATGPT_PLAN_LOGIN_MISSING' });
});

test('an unreadable Codex login surfaces instead of reading as missing', async () => {
  await writeFile(join(home, 'file'), 'x');
  vi.stubEnv('CODEX_HOME', join(home, 'file'));
  await expect(readChatgptLogin()).rejects.toMatchObject({ code: 'AI_PROVIDER_SECRET_FAILED' });
});

test('a login that expires too soon is reported as stale', async () => {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const accessToken = `${encode({ alg: 'none' })}.${encode({ exp: Math.floor(Date.now() / 1000) + 60 })}.x`;
  await writeFile(
    join(home, 'auth.json'),
    JSON.stringify({
      auth_mode: 'chatgpt',
      tokens: { access_token: accessToken, account_id: 'account' },
    }),
  );
  await expect(readChatgptLogin()).rejects.toMatchObject({ code: 'CHATGPT_PLAN_LOGIN_STALE' });
});
