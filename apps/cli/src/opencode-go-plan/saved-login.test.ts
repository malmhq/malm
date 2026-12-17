import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readOpencodeGoLogin, savedLoginPath, saveOpencodeGoLogin } from './saved-login.ts';

const now = Date.parse('2026-12-17T10:00:00Z');
const minute = 60_000;
const oldRefresh = 'old-refresh-sentinel';
const newRefresh = 'new-refresh-sentinel';
let root: string;
let server: Server;
let requests: { url: string; body: unknown }[];
let status: number;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'malm-oc-refresh-'));
  vi.stubEnv('MALM_HOME', root);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  requests = [];
  status = 200;
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      requests.push({ url: request.url ?? '', body: JSON.parse(body) });
      setTimeout(() => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify(
            status === 200
              ? {
                  access_token: 'new-access-sentinel',
                  refresh_token: newRefresh,
                  expires_in: 7200,
                  org_id: 'wrk_2',
                }
              : { error: 'invalid_grant' },
          ),
        );
      }, 150);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  expect.assert(address && typeof address !== 'string');
  const { port } = address;
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    expect(url).toBe('https://opencode.ai/console/auth/device/token');
    return realFetch(`http://127.0.0.1:${String(port)}/token`, init);
  });
  await saveOpencodeGoLogin({
    kind: 'sign-in',
    access: 'old-access-sentinel',
    refresh: oldRefresh,
    expires_at: now + 5 * minute,
    workspace: 'wrk_1',
  });
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  server.close();
  await rm(root, { recursive: true, force: true });
});

test('two reads of an expiring login refresh once, save the rotated token and deliver only the new access token', async () => {
  const delivered = await Promise.all([readOpencodeGoLogin(), readOpencodeGoLogin()]);
  expect(delivered).toStrictEqual(['new-access-sentinel\nwrk_2', 'new-access-sentinel\nwrk_2']);
  expect(requests).toStrictEqual([
    {
      url: '/token',
      body: { grant_type: 'refresh_token', refresh_token: oldRefresh, client_id: 'opencode-cli' },
    },
  ]);
  expect(JSON.parse(await readFile(savedLoginPath(), 'utf8'))).toStrictEqual({
    kind: 'sign-in',
    access: 'new-access-sentinel',
    refresh: newRefresh,
    expires_at: now + 7200 * 1000,
    workspace: 'wrk_2',
  });
  for (const content of delivered) {
    expect(content).not.toContain(newRefresh);
    expect(content).not.toContain(oldRefresh);
  }
});

test('a refused refresh is STALE, names the status, leaks no token and keeps the saved login', async () => {
  status = 400;
  const error = await readOpencodeGoLogin().catch((caught: unknown) => caught);
  expect.assert(error instanceof Error);
  expect(error).toMatchObject({ code: 'OPENCODE_GO_PLAN_LOGIN_STALE' });
  expect(error.message).toContain('400');
  expect(error.message).not.toContain(oldRefresh);
  expect(JSON.parse(await readFile(savedLoginPath(), 'utf8'))).toMatchObject({
    refresh: oldRefresh,
  });
});
