/**
 * The documented MCP sign-in on a local server: the built CLI, the real API process with the
 * settings `malm server up` gives it, a browser redirect, and the refresh at trial start.
 */
import { execFile, spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, onTestFinished, test, vi } from 'vitest';
import { parse } from 'yaml';
import { runAuthAdmin } from '../../apps/api/src/auth/built-in/admin.ts';
import { scopeControllerSecrets } from '../../apps/api/src/evals/executions/controller/credential-gates.ts';
import type { Transaction } from '../../apps/api/src/database/connection.ts';
import { secretCipher } from '../../apps/api/src/secrets/encryption.ts';
import { secretOAuth } from '../../apps/api/src/secrets/oauth.ts';
import { readSecret } from '../../apps/api/src/secrets/service.ts';
import { buildCliArtifact } from '../../apps/cli/build.ts';
import { adminPasswordOutputSchema } from '../api/built-in-auth.schema.ts';
import { childOutputSchema } from '../cli/named-server.schema.ts';
import {
  dbUrl,
  enableRoleLogin,
  openDisposablePostgres,
  rolePassword,
} from '../support/disposable-postgres.fixture.ts';
import { mcpOrigin, resource, startOAuthProvider } from './oauth-provider.fixture.ts';
import './oauth-provider.preload.ts';
import { cliOutputSchema, composeApiSchema } from './oauth-sign-in.schema.ts';

const root = join(import.meta.dirname, '../..');
const keyring = { active: 'test', keys: { test: 'ab'.repeat(32) } };
const authSecret = 'oauth-sign-in-integration-secret-32';

const freePort = async () => {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const address = probe.address();
  await new Promise((done) => probe.close(done));
  expect.assert(address && typeof address !== 'string');
  return address.port;
};

/** What compose.yaml gives the API container once `malm server up` has filled in its address. */
const composeEnvironment = async (origin: string) => {
  const source = await readFile(join(root, 'infra/compose/compose.yaml'), 'utf8');
  const filled = Object.entries(composeApiSchema.parse(parse(source))).map(
    ([name, value]): [string, string] => [
      name,
      value
        .replaceAll('${MALM_ORIGIN}', origin)
        .replaceAll(/\$\{\w+:-\}/gu, '')
        .replaceAll(/\$\{\w+\}/gu, 'fixture'),
    ],
  );
  return Object.fromEntries(filled);
};

/** The API as its own process; only what differs outside a container is replaced. */
const startApi = async (scratch: string, provider: NodeJS.ProcessEnv) => {
  const database = await openDisposablePostgres('oauth-sign-in');
  onTestFinished(database.close);
  const roleUrl = async (role: string) => {
    await enableRoleLogin(role);
    return Object.assign(new URL(database.url), { username: role, password: rolePassword }).href;
  };
  const origin = `http://127.0.0.1:${String(await freePort())}`;
  const keys = join(scratch, 'secret-keys.json');
  await writeFile(keys, JSON.stringify(keyring));
  await chmod(keys, 0o600);
  const auth = {
    AUTH_DATABASE_URL: await roleUrl('malm_auth'),
    BETTER_AUTH_SECRET: authSecret,
    BETTER_AUTH_URL: origin,
  };
  const api = spawn(
    process.execPath,
    [
      ...['--import', import.meta.resolve('tsx')],
      ...['--import', new URL('oauth-provider.preload.ts', import.meta.url).href],
      join(root, 'apps/api/src/main.ts'),
    ],
    {
      env: {
        PATH: process.env['PATH'],
        ...(await composeEnvironment(origin)),
        ...auth,
        DATABASE_URL: await roleUrl('malm_api'),
        S3_ENDPOINT: 'http://127.0.0.1:9',
        SECRET_KEYS_FILE: keys,
        API_HOST: '127.0.0.1',
        API_PORT: new URL(origin).port,
        API_PRIVATE_HOST: '127.0.0.1',
        API_PRIVATE_PORT: String(await freePort()),
        ...provider,
      },
    },
  );
  const exited = new Promise((done) => api.once('exit', done));
  onTestFinished(async () => {
    api.kill();
    await exited;
  });
  const log: string[] = [];
  for (const stream of [api.stdout, api.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk: string) => log.push(chunk));
  }
  await expect
    .poll(
      () =>
        fetch(`${origin}/v1/me`).then(
          ({ status }) => status,
          () => log.join(''),
        ),
      {
        timeout: 30_000,
      },
    )
    .toBe(401);
  const admin = await runAuthAdmin(
    ['create-admin', '--email', 'oauth@example.test', '--name', 'OAuth', '--org', 'OAuth'].concat([
      '--password-source',
      'stdin',
    ]),
    auth,
    () => Promise.resolve('synthetic-oauth-password'),
  );
  expect.assert(admin.ok);
  const { apiKey, organization } = adminPasswordOutputSchema.parse(admin.output);
  return { origin, apiKey, orgId: organization.id, database, log };
};

const cli = async (scratch: string, env: NodeJS.ProcessEnv) => {
  await buildCliArtifact(join(scratch, 'cli'));
  return async (...args: string[]) => {
    const done = await promisify(execFile)(
      process.execPath,
      [join(scratch, 'cli/dist/index.js'), '--json', ...args],
      { cwd: scratch, env: { PATH: '', HOME: scratch, MALM_HOME: join(scratch, 'home'), ...env } },
    ).catch((error: unknown) => error);
    const output: unknown = JSON.parse(childOutputSchema.parse(done).stdout);
    const parsed = cliOutputSchema.safeParse(output);
    expect.assert(parsed.success, JSON.stringify(output));
    return parsed.data.data;
  };
};

/** A GET the preload sends to the fake provider: the person's browser, and the agent in a trial. */
const visit = (url: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number | undefined; location: string }>((done, fail) => {
    get(url, { headers }, (response) => {
      response.resume();
      done({ status: response.statusCode, location: response.headers.location ?? '' });
    }).on('error', fail);
  });

/** What the controller does at trial start, with its own database role. */
const tokenForTrial = async (
  { database, orgId }: Awaited<ReturnType<typeof startApi>>,
  secretId: string,
) => {
  const controller = await database.connect('malm_controller');
  const tenant = <T>(work: (tx: Transaction, org: { id: string }) => Promise<T>) =>
    controller.transaction(async (tx) => {
      await scopeControllerSecrets(tx, orgId);
      return work(tx, { id: orgId });
    });
  const row = await tenant((tx) => readSecret(tx, orgId, secretId));
  const payload = await secretOAuth(secretCipher(keyring)).runtime(tenant, row, 20 * 60);
  return payload.oauth?.access_token ?? '';
};

test.skipIf(!dbUrl)(
  'malm secrets authorize signs in to an MCP server from a local server, and a trial gets a fresh token',
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'malm-oauth-sign-in-'));
    onTestFinished(() => rm(scratch, { recursive: true, force: true }));
    const provider = await startOAuthProvider(scratch);
    onTestFinished(async () => {
      await provider.close();
      vi.unstubAllEnvs();
    });
    for (const [name, value] of Object.entries(provider.env)) {
      vi.stubEnv(name, value);
    }
    const api = await startApi(scratch, provider.env);
    const malm = await cli(scratch, { MALM_API_KEY: api.apiKey, MALM_API_ORIGIN: api.origin });
    await writeFile(
      join(scratch, 'oauth.json'),
      JSON.stringify({ type: 'oauth2', flow: 'authorization_code', resource }),
    );
    const secret = await malm(
      ...['secrets', 'add', 'example-mcp', '--use', 'trial', '--destination', mcpOrigin],
      ...['--oauth-config', 'oauth.json'],
    );

    const started = await malm('secrets', 'authorize', 'example-mcp');
    const consent = new URL(String(started['authorization_url']));
    expect(consent.searchParams.get('redirect_uri')).toBe(
      `${api.origin}/v1/secrets/oauth/callback`,
    );
    const approved = await visit(consent.href);
    const callback = new URL(approved.location);
    expect(callback.origin + callback.pathname).toBe(`${api.origin}/v1/secrets/oauth/callback`);

    // A callback whose state Malm did not seal changes nothing; the real one works once.
    const forged = new URL(callback);
    forged.searchParams.set('state', 'forged');
    expect((await fetch(forged)).status).toBe(400);
    const finished = await fetch(callback, { redirect: 'manual' });
    expect({ status: finished.status, body: await finished.text() }).toStrictEqual({
      status: 200,
      body: 'Secret authorized. Return to the Malm CLI. No evaluation was started.',
    });
    expect((await fetch(callback)).status).toBe(400);
    expect(await malm('secrets', 'authorize', 'example-mcp', '--poll')).toMatchObject({
      status: 'authorized',
    });

    const token = await tokenForTrial(api, String(secret['id']));
    expect((await visit(resource)).status).toBe(401);
    expect((await visit(resource, { authorization: `Bearer ${token}` })).status).toBe(200);

    // One code, then an access and a refresh token from the sign-in and again from the refresh.
    expect(provider.issued).toHaveLength(5);
    const secrets = [...provider.issued, callback.searchParams.get('state') ?? ''];
    expect(secrets.filter((value) => api.log.join('').includes(value))).toStrictEqual([]);
  },
  120_000,
);
