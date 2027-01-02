/**
 * The real API process with the settings `malm server up` gives it, a fake provider, a trace
 * collector, and browsers with and without the right Malm session.
 */
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { get } from 'node:https';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { build } from 'esbuild';
import { afterAll, beforeAll, expect, vi } from 'vitest';
import { parse } from 'yaml';
import { text } from 'node:stream/consumers';
import apiPackage from '../../apps/api/package.json' with { type: 'json' };
import { bundleOptions } from '../../apps/api/esbuild.ts';
import { runAuthAdmin } from '../../apps/api/src/auth/built-in/admin.ts';
import { adminPasswordOutputSchema } from '../api/built-in-auth.schema.ts';
import {
  enableRoleLogin,
  openDisposablePostgres,
  rolePassword,
} from '../support/disposable-postgres.fixture.ts';
import { issuer, mcpOrigin, resource, startOAuthProvider } from './oauth-provider.fixture.ts';
import { oauthRefusal } from '../../apps/api/src/secrets/oauth-public-routes.ts';
import './oauth-provider.preload.ts';
import { composeApiSchema, secretAnswerSchema } from './oauth-sign-in.schema.ts';

const root = join(import.meta.dirname, '../..');
export const keyring = { active: 'test', keys: { test: 'ab'.repeat(32) } };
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

export const password = 'synthetic-oauth-password';
const cleanups: (() => Promise<unknown>)[] = [];

/** An organization with an admin who has a password, as `malm server up` makes one. */
const createOrganization = async (auth: Record<string, string>, name: string) => {
  const email = `${name}@example.test`;
  const created = await runAuthAdmin(
    ['create-admin', '--email', email, '--name', name, '--org', name].concat([
      '--password-source',
      'stdin',
    ]),
    auth,
    () => Promise.resolve(password),
  );
  expect.assert(created.ok);
  const { apiKey, organization } = adminPasswordOutputSchema.parse(created.output);
  return { email, apiKey, orgId: organization.id };
};

/** Takes what the API exports as OpenTelemetry traces. */
const startCollector = async () => {
  const traces: string[] = [];
  const server = createHttpServer((request, response) => {
    void text(request).then((body) => {
      traces.push(body);
      response.writeHead(200).end();
    });
  });
  const port = await freePort();
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  cleanups.push(() => new Promise((done) => server.close(done)));
  return { traces, port };
};

/** The API as the release image runs it: its bundle, with tracing loaded first. */
const bundleApi = async (scratch: string) => {
  const source = join(root, 'apps/api/src');
  const outdir = join(scratch, 'dist');
  await build({
    entryPoints: ['main.ts', 'observability/instrument.ts'].map((file) => join(source, file)),
    outbase: source,
    outdir,
    ...bundleOptions(root),
    // The API's own node_modules lacks what only the shared packages use, so that is bundled.
    packages: 'bundle',
    external: Object.keys(apiPackage.dependencies),
  });
  await writeFile(join(scratch, 'package.json'), '{"type":"module"}');
  await symlink(join(root, 'apps/api/node_modules'), join(scratch, 'node_modules'));
  return outdir;
};

/** The API as its own process; only what differs outside a container is replaced. */
const startApi = async (scratch: string, provider: NodeJS.ProcessEnv) => {
  const database = await openDisposablePostgres('oauth-sign-in');
  cleanups.push(database.close);
  const roleUrl = async (role: string) => {
    await enableRoleLogin(role);
    return Object.assign(new URL(database.url), { username: role, password: rolePassword }).href;
  };
  const origin = `http://127.0.0.1:${String(await freePort())}`;
  const collector = await startCollector();
  const keys = join(scratch, 'secret-keys.json');
  await writeFile(keys, JSON.stringify(keyring));
  await chmod(keys, 0o600);
  const auth = {
    AUTH_DATABASE_URL: await roleUrl('malm_auth'),
    BETTER_AUTH_SECRET: authSecret,
    BETTER_AUTH_URL: origin,
  };
  const dist = await bundleApi(scratch);
  const api = spawn(
    process.execPath,
    [
      ...['--import', new URL('oauth-provider.preload.ts', import.meta.url).href],
      ...['--import', join(dist, 'observability/instrument.js')],
      join(dist, 'main.js'),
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
        OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${String(collector.port)}`,
        OTEL_BSP_SCHEDULE_DELAY: '100',
        ...provider,
      },
    },
  );
  const exited = new Promise((done) => api.once('exit', done));
  cleanups.push(async () => {
    api.kill();
    await exited;
  });
  const log: string[] = [];
  for (const stream of [api.stdout, api.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk: string) => log.push(chunk));
  }
  await vi.waitFor(
    async () => {
      const { status } = await fetch(`${origin}/v1/me`).catch(() => ({ status: log.join('') }));
      expect(status).toBe(401);
    },
    { timeout: 30_000, interval: 200 },
  );
  return { origin, auth, database, log, traces: collector.traces };
};

const startStack = async (settings: Record<string, string>) => {
  const scratch = await mkdtemp(join(tmpdir(), 'malm-oauth-sign-in-'));
  cleanups.push(() => rm(scratch, { recursive: true, force: true }));
  const provider = await startOAuthProvider(scratch);
  cleanups.push(provider.close);
  for (const [name, value] of Object.entries(provider.env)) {
    vi.stubEnv(name, value);
  }
  const api = await startApi(scratch, { ...provider.env, ...settings });
  const home = await createOrganization(api.auth, 'home');
  const people = {
    admin: home.email,
    outsider: (await createOrganization(api.auth, 'outsider')).email,
    member: (await createOrganization(api.auth, 'member')).email,
    colleague: (await createOrganization(api.auth, 'colleague')).email,
    newcomer: (await createOrganization(api.auth, 'newcomer')).email,
  };
  const addMember = (person: 'member' | 'colleague', role: string) =>
    api.database.admin
      .execute(sql`INSERT INTO auth.member(id, organization_id, user_id, role, created_at)
      SELECT gen_random_uuid(), ${home.orgId}::uuid, id, ${role}, now() FROM auth."user"
      WHERE email = ${people[person]}`);
  await addMember('member', 'member');
  // A second owner, so that `admin` can lose the role: an organization keeps one.
  await addMember('colleague', 'owner');
  return { ...api, ...home, people, provider, scratch };
};
let stack: Awaited<ReturnType<typeof startStack>> | undefined;
export const fixture = () => {
  expect.assert(stack);
  return stack;
};

/** A new browser session for one person: the cookie their browser sends to Malm. */
export const signIn = async (person: keyof ReturnType<typeof fixture>['people']) => {
  const { origin, people } = fixture();
  const response = await fetch(`${origin}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ email: people[person], password }),
  });
  expect(response.status).toBe(200);
  return response.headers
    .getSetCookie()
    .map((entry) => entry.split(';')[0])
    .join('; ');
};

/** One request to the provider; the preload sends it to the fake one. */
const visitProvider = (url: string) =>
  new Promise<string>((done, fail) => {
    get(url, (response) => {
      response.resume();
      done(response.headers.location ?? '');
    }).on('error', fail);
  });

type Visit = { cookie?: string; method?: string; until?: string };
type Page = { url: string; status: number; body: string };

/** One stop of a browser: where it is sent next, or the page it ends on. */
const stop = async (
  url: string,
  { cookie = '', method = 'GET' }: Visit,
): Promise<string | Page> => {
  const { origin } = fixture();
  if (!url.startsWith(origin)) {
    return visitProvider(url);
  }
  const response = await fetch(url, { method, redirect: 'manual', headers: { cookie } });
  return (
    response.headers.get('location') ?? {
      url,
      status: response.status,
      body: await response.text(),
    }
  );
};

/** Follows a link as a browser does, up to sign-in or `until`; Malm alone gets its cookie. */
export const open = async (link: string, visit: Visit = {}): Promise<Page> => {
  const ends = [`${fixture().origin}/sign-in`].concat(visit.until ?? []);
  let url = link;
  do {
    const next = await stop(url, visit);
    if (typeof next !== 'string') {
      return next;
    }
    url = next;
  } while (!ends.some((end) => url.startsWith(end)));
  return { url, status: 302, body: '' };
};

/** A call to the secrets API with the organization's key, which the person `admin` created. */
const callApi = async (path: string, body: object) => {
  const { origin, apiKey, orgId } = fixture();
  const response = await fetch(`${origin}/v1/orgs/${orgId}/secrets${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return secretAnswerSchema.parse(await response.json());
};
export const oauthConfig = { type: 'oauth2', flow: 'authorization_code', resource };

/** A secret that waits for its first sign-in. */
export const addSecret = async (name: string) => {
  const input = { name, use: 'trial', destinations: [mcpOrigin], auth: oauthConfig };
  const { id = '' } = await callApi('', input);
  const call = (action: 'authorize' | 'poll') =>
    callApi(`/${id}/oauth/${action}`, { expected_revision: 1 });
  return { id, authorize: () => call('authorize'), poll: () => call('poll') };
};

/** A secret whose sign-in `admin` started and which waits for their browser. */
export const startSignIn = async (name: string) => {
  const { id, authorize, poll } = await addSecret(name);
  const { authorization_url: link } = await authorize();
  expect.assert(link);
  const stored = async () => {
    const { rows } = await fixture().database.admin.execute(
      sql`SELECT encrypted_token, check_status FROM malm.secrets WHERE name = ${name}`,
    );
    return rows[0];
  };
  return { id, link, authorize, poll, stored, before: await stored() };
};

/** The address the provider sends a browser back to, with its code and state. */
export const approve = async (link: string, cookie: string) => {
  const left = await open(link, { cookie, until: issuer });
  const { url } = await open(left.url, { until: `${fixture().origin}/v1/` });
  expect(new URL(url).searchParams.has('code')).toBe(true);
  return url;
};

/** Changes the role of `admin` in their organization. */
export const setAdminRole = (role: string) =>
  fixture().database.admin.execute(sql`UPDATE auth.member SET role = ${role}
    WHERE organization_id = ${fixture().orgId}
      AND user_id = (SELECT id FROM auth."user" WHERE email = ${fixture().people.admin})`);

export const authorized = {
  status: 200,
  body: 'Secret authorized. Return to the Malm CLI. No evaluation was started.',
};
/** The consent page in the wrong browser. */
export const refused = { status: 403, body: oauthRefusal };
/** The provider's return when it does not finish a sign-in, whatever the cause. */
export const notCompleted = {
  status: 400,
  body: 'Authorization was not completed. Return to Malm, check the secret and authorize again. No evaluation was started.',
};
export const answer = ({ status, body }: Page) => ({
  status,
  body,
});

/** Starts the API, with any extra settings, and the fake provider for the tests of one file. */
export const useSignInStack = (settings: Record<string, string> = {}) => {
  beforeAll(async () => {
    stack = await startStack(settings);
  }, 120_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    for (const cleanup of cleanups.toReversed()) {
      await cleanup();
    }
  });
};
