/**
 * #870, through the built CLI: a stand-in for the hosted server holds the last login.
 * The child has a temporary HOME, a file for a keychain and no host name lookups.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { jsonObjectSchema, parseJson } from '@malm/contracts';
import { buildCliArtifact } from '../../apps/cli/build.ts';
import { childOutputSchema } from './named-server.schema.ts';

const organization = '20000000-0000-4000-8000-000000000001';
const keyId = '20000000-0000-4000-8000-000000000002';
const requests: string[] = [];
let scratch: string;
let server: Server;
let origin: string;

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'malm-named-server-'));
  await buildCliArtifact(join(scratch, 'cli'));
  server = createServer((request, response) => {
    requests.push(`${request.method ?? ''} ${request.url ?? ''}`);
    if (request.method === 'DELETE') {
      response.writeHead(204).end();
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    response.end(
      JSON.stringify({
        actor: { kind: 'api-key', id: 'fixture' },
        organization: { id: organization, name: 'Hosted', status: 'active' },
      }),
    );
  });
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
  const address = server.address();
  expect.assert(address && typeof address !== 'string');
  origin = `http://127.0.0.1:${String(address.port)}`;
  await malm('logged-in', [
    '--api-origin',
    origin,
    '--allow-loopback-http',
    'login',
    '--api-key-env',
    'FIXTURE_KEY',
  ]);
}, 300_000);

afterAll(async () => {
  server.close();
  await rm(scratch, { recursive: true, force: true });
});

/** Runs the built CLI with `home` as MALM_HOME. Nothing is inherited but PATH. */
const malm = async (home: string, args: string[]) => {
  const preload = new URL('./fake-machine.preload.ts', import.meta.url).href;
  const run = await promisify(execFile)(
    process.execPath,
    ['--import', preload, join(scratch, 'cli/dist/index.js'), '--json', ...args],
    {
      cwd: scratch,
      env: {
        PATH: process.env['PATH'],
        HOME: scratch,
        MALM_HOME: join(scratch, home),
        FAKE_KEYRING: join(scratch, 'keyring.json'),
        FIXTURE_KEY: 'malm_0123456789012345678901234567890123456789',
      },
    },
  ).catch((error: unknown) => error);
  const { stdout } = childOutputSchema.parse(run);
  return jsonObjectSchema.parse(parseJson(stdout.trim().split('\n').at(-1) ?? ''));
};

test('a fresh MALM_HOME does not write to the server of a login made in another one', async () => {
  requests.length = 0;
  const result = await malm('fresh', ['api-keys', 'delete', keyId]);
  expect(result).toMatchObject({ ok: false, error: { code: 'ORIGIN_REQUIRED' } });
  expect(requests).toStrictEqual([]);
});

test('a write names the server it acted on', async () => {
  requests.length = 0;
  const result = await malm('logged-in', ['api-keys', 'delete', keyId]);
  expect(result).toMatchObject({ ok: true, server: origin });
  expect(requests).toStrictEqual([
    'GET /v1/me',
    `DELETE /v1/orgs/${organization}/api-keys/${keyId}`,
  ]);
});

test('a read does not add the server field', async () => {
  const result = await malm('logged-in', ['whoami']);
  expect(result).toMatchObject({ ok: true });
  expect(result['server']).toBeUndefined();
});
