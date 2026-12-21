import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test, vi } from 'vitest';
import { openDatabase } from '../database/connection.ts';
import { buildServers } from '../server.ts';
import { unusedBuiltIn } from '../auth/built-in/unused.fixture.ts';

vi.mock('../database/client.ts', () => ({
  checkRuntimeRole: vi.fn(),
  inOrganization: vi.fn(),
  inOrganizationWrite: vi.fn(),
}));

test('serves the web app for page routes and leaves API paths to the API', async () => {
  const root = await mkdtemp(join(tmpdir(), 'web-app-'));
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'index.html'), '<div id="root"></div>');
  await writeFile(join(root, 'assets', 'app.js'), 'console.log(1)');
  const pool = openDatabase('postgresql://unused:unused@127.0.0.1:1/unused');
  const { publicApi, privateApi, telemetry } = await buildServers({
    ...unusedBuiltIn,
    pool,
    webAppDirectory: root,
  });
  onTestFinished(async () => {
    await Promise.all([publicApi.close(), privateApi.close()]);
    await telemetry.shutdown();
    await pool.$client.end();
  });
  const get = async (url: string) => {
    const { statusCode, body, headers } = await publicApi.inject({ url });
    return { statusCode, body, headers };
  };
  const framing = {
    'x-frame-options': 'DENY',
    'content-security-policy': "frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
  };
  for (const url of ['/assets/app.js', '/evaluations/1/trace']) {
    expect((await get(url)).headers).toMatchObject(framing);
  }
  expect((await get('/assets/app.js')).body).toBe('console.log(1)');
  expect((await get('/evaluations/1/trace')).body).toBe('<div id="root"></div>');
  expect((await get('/config.json')).body).toBe('{}');
  expect((await get('/assets/missing.js')).statusCode).toBe(404);
  const unknown = await get('/v1/unknown');
  expect(unknown.statusCode).toBe(404);
  expect(JSON.parse(unknown.body)).toMatchObject({ error: { code: 'NOT_FOUND' } });
});
