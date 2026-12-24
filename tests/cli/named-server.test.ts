/**
 * #870, through the built CLI: local servers stand in for a hosted and a staging server.
 * Each child has a temporary HOME, one file as the keychain every MALM_HOME shares and no
 * host name lookups.
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
const missingKeyId = '20000000-0000-4000-8000-000000000003';
let scratch: string;
const servers: Server[] = [];

/** Answers who the key is and every DELETE; everything it was asked is in `requests`. */
const standIn = async () => {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(`${request.method ?? ''} ${request.url ?? ''}`);
    response.setHeader('Content-Type', 'application/json');
    if (request.url?.endsWith(missingKeyId)) {
      response.writeHead(404).end(
        JSON.stringify({
          error: {
            code: 'API_KEY_NOT_FOUND',
            message: 'No such key.',
            retryable: false,
            request_id: 'fixture-request',
          },
        }),
      );
      return;
    }
    if (request.method === 'DELETE') {
      response.writeHead(204).end();
      return;
    }
    response.end(
      JSON.stringify({
        actor: { kind: 'api-key', id: 'fixture' },
        organization: { id: organization, name: 'Fixture', status: 'active' },
      }),
    );
  });
  servers.push(server);
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
  const address = server.address();
  expect.assert(address && typeof address !== 'string');
  return { origin: `http://127.0.0.1:${String(address.port)}`, requests };
};
let hosted: Awaited<ReturnType<typeof standIn>>;
let staging: typeof hosted;

/** Runs the built CLI with `home` as MALM_HOME. Nothing is inherited but PATH. */
const run = async (home: string, args: string[], env: Record<string, string> = {}) => {
  const preload = new URL('./fake-machine.preload.ts', import.meta.url).href;
  const done = await promisify(execFile)(
    process.execPath,
    ['--import', preload, join(scratch, 'cli/dist/index.js'), ...args],
    {
      cwd: join(scratch, 'project'),
      env: {
        PATH: process.env['PATH'],
        HOME: scratch,
        MALM_HOME: join(scratch, home),
        FAKE_KEYRING: join(scratch, 'keyring.json'),
        FIXTURE_KEY: 'fixture-only-key',
        ...env,
      },
    },
  ).catch((error: unknown) => error);
  return childOutputSchema.parse(done);
};
const malm = async (home: string, args: string[], env?: Record<string, string>) => {
  const { stdout } = await run(home, ['--json', ...args], env);
  return jsonObjectSchema.parse(parseJson(stdout.trim().split('\n').at(-1) ?? ''));
};
const login = (home: string, { origin }: typeof hosted) =>
  malm(home, [
    '--api-origin',
    origin,
    '--allow-loopback-http',
    'login',
    '--api-key-env',
    'FIXTURE_KEY',
  ]);
const logout = (home: string, ...options: string[]) => malm(home, [...options, 'logout']);
const remove = (home: string, id = keyId) => malm(home, ['api-keys', 'delete', id]);
const originRequired = { ok: false, error: { code: 'ORIGIN_REQUIRED' } };

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'malm-named-server-'));
  await buildCliArtifact(join(scratch, 'cli'));
  // Commands run in a project that is not the home directory, as `eval setup` requires.
  await mkdir(join(scratch, 'project'));
  await copyFile(
    join(import.meta.dirname, '../acceptance/canary/evals/claude-cli-npm/eval.json'),
    join(scratch, 'project/eval.json'),
  );
  hosted = await standIn();
  staging = await standIn();
}, 300_000);

afterAll(async () => {
  for (const server of servers) {
    server.close();
  }
  await rm(scratch, { recursive: true, force: true });
});

test('every login names its server', async () => {
  expect(await login('default', hosted)).toMatchObject({ ok: true, server: hosted.origin });
});

test('a fresh MALM_HOME refuses to write to the server of another home’s login', async () => {
  hosted.requests.length = 0;
  for (const args of [
    ['api-keys', 'delete', keyId],
    ['secrets', 'add', 'anthropic', '--use', 'model', '--from-env', 'FIXTURE_KEY'],
    ['eval', 'setup'],
    ['eval', 'execute', '--evaluation', keyId],
  ]) {
    expect(await malm('fresh', args), args.join(' ')).toMatchObject(originRequired);
  }
  expect(await malm('fresh', ['whoami'], { MALM_API_KEY: 'fixture-only-key' })).toMatchObject(
    originRequired,
  );
  expect(await malm('default', ['whoami'], { MALM_API_KEY: 'fixture-only-key' })).toMatchObject({
    error: { code: 'KEY_LOGIN_SERVER' },
  });
  expect(hosted.requests).toStrictEqual([]);
}, 300_000);

test('a write names the server it acted on, on success and on failure; a read does not', async () => {
  expect(await remove('default')).toMatchObject({ ok: true, server: hosted.origin });
  expect(await remove('default', missingKeyId)).toMatchObject({
    ok: false,
    server: hosted.origin,
  });
  expect((await malm('default', ['whoami']))['server']).toBeUndefined();

  const person = { FAKE_TTY: '1' };
  const succeeded = await run('default', ['api-keys', 'delete', keyId], person);
  expect(succeeded.stdout).toContain(`Server         ${hosted.origin}`);
  const failed = await run('default', ['api-keys', 'delete', missingKeyId], person);
  expect(failed['stderr']).toContain(`Server           ${hosted.origin}`);
}, 300_000);

test('a reused home keeps its own server after another home signs in elsewhere', async () => {
  await login('test', staging);
  await login('default', hosted);
  hosted.requests.length = 0;
  expect(await remove('test')).toMatchObject({ ok: true, server: staging.origin });
  expect(hosted.requests).toStrictEqual([]);

  // Logout elsewhere, even naming the other home's server, leaves this home's record.
  await logout('default', '--api-origin', staging.origin, '--allow-loopback-http');
  expect(await malm('test', ['whoami'])).toMatchObject({ error: { code: 'NOT_SIGNED_IN' } });
  expect(await remove('default')).toMatchObject({ server: hosted.origin });

  // Logout here clears it.
  await logout('test');
  expect(await remove('test')).toMatchObject(originRequired);
}, 300_000);

test('a login made before the home recorded its server is adopted once', async () => {
  await login('old', staging);
  const keyring = join(scratch, 'keyring.json');
  const index = join(scratch, 'old/credentials/profiles.json');
  const storeServer = async ({ origin }: typeof hosted) => {
    const entries = jsonObjectSchema.parse(parseJson(await readFile(keyring, 'utf8')));
    await writeFile(
      keyring,
      JSON.stringify({
        ...entries,
        'malm-cli-profile/server:default': JSON.stringify({
          origin,
          chosen_at: '2026-01-01T00:00:00.000Z',
        }),
      }),
    );
  };
  // What the earlier CLI left: the entry in the shared store, listed in the home, no record.
  await storeServer(staging);
  const listed = parseJson(await readFile(index, 'utf8'));
  expect.assert(Array.isArray(listed));
  await writeFile(index, JSON.stringify([...listed, 'server:default']));
  await rm(join(scratch, 'old/credentials/servers.json'));

  expect(await remove('old')).toMatchObject({ ok: true, server: staging.origin });
  await storeServer(hosted);
  expect(await remove('old')).toMatchObject({ ok: true, server: staging.origin });
  await logout('old');
  expect(await remove('old')).toMatchObject(originRequired);
}, 300_000);
