/**
 * The documented MCP sign-in on a local server: the built CLI, the real API process with the
 * settings `malm server up` gives it, and browsers with and without the right Malm session.
 */
import { execFile, spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { parse } from 'yaml';
import { runAuthAdmin } from '../../apps/api/src/auth/built-in/admin.ts';
import { buildCliArtifact } from '../../apps/cli/build.ts';
import { adminPasswordOutputSchema } from '../api/built-in-auth.schema.ts';
import { childOutputSchema } from '../cli/named-server.schema.ts';
import {
  dbUrl,
  enableRoleLogin,
  openDisposablePostgres,
  rolePassword,
} from '../support/disposable-postgres.fixture.ts';
import { issuer, mcpOrigin, resource, startOAuthProvider } from './oauth-provider.fixture.ts';
import { oauthRefusal } from '../../apps/api/src/secrets/oauth-public-routes.ts';
import './oauth-provider.preload.ts';
import { cliOutputSchema, composeApiSchema, secretAnswerSchema } from './oauth-sign-in.schema.ts';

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

const password = 'synthetic-oauth-password';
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

/** The API as its own process; only what differs outside a container is replaced. */
const startApi = async (scratch: string, provider: NodeJS.ProcessEnv) => {
  const database = await openDisposablePostgres('oauth-sign-in');
  cleanups.push(database.close);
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
  return { origin, auth, database, log };
};

const startStack = async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'malm-oauth-sign-in-'));
  cleanups.push(() => rm(scratch, { recursive: true, force: true }));
  const provider = await startOAuthProvider(scratch);
  cleanups.push(provider.close);
  for (const [name, value] of Object.entries(provider.env)) {
    vi.stubEnv(name, value);
  }
  const api = await startApi(scratch, provider.env);
  const home = await createOrganization(api.auth, 'home');
  const people = {
    admin: home.email,
    outsider: (await createOrganization(api.auth, 'outsider')).email,
    member: (await createOrganization(api.auth, 'member')).email,
    colleague: (await createOrganization(api.auth, 'colleague')).email,
  };
  const setRole = (person: 'member' | 'colleague', role: string) =>
    api.database.admin
      .execute(sql`INSERT INTO auth.member(id, organization_id, user_id, role, created_at)
      SELECT gen_random_uuid(), ${home.orgId}::uuid, id, ${role}, now() FROM auth."user"
      WHERE email = ${people[person]}`);
  await setRole('member', 'member');
  await setRole('colleague', 'admin');
  return { ...api, ...home, people, provider, scratch };
};
let stack: Awaited<ReturnType<typeof startStack>> | undefined;
const fixture = () => {
  expect.assert(stack);
  return stack;
};

/** A new browser session for one person: the cookie their browser sends to Malm. */
const signIn = async (person: keyof ReturnType<typeof fixture>['people']) => {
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
const open = async (link: string, visit: Visit = {}): Promise<Page> => {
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

const callApi = async (path: string, body: object) => {
  const { origin, apiKey, orgId } = fixture();
  const response = await fetch(`${origin}/v1/orgs/${orgId}/secrets${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return secretAnswerSchema.parse(await response.json());
};
const oauthConfig = { type: 'oauth2', flow: 'authorization_code', resource };

/** A secret whose sign-in was started and waits for a browser. */
const startSignIn = async (name: string) => {
  const input = { name, use: 'trial', destinations: [mcpOrigin], auth: oauthConfig };
  const { id } = await callApi('', input);
  const { authorization_url: link } = await callApi(`/${id ?? ''}/oauth/authorize`, {
    expected_revision: 1,
  });
  expect.assert(link);
  const stored = async () => {
    const { rows } = await fixture().database.admin.execute(
      sql`SELECT encrypted_token, check_status FROM malm.secrets WHERE name = ${name}`,
    );
    return rows[0];
  };
  return { link, stored, before: await stored() };
};

const authorized = {
  status: 200,
  body: 'Secret authorized. Return to the Malm CLI. No evaluation was started.',
};
const refused = { status: 403, body: oauthRefusal };
const answer = ({ status, body }: Page) => ({
  status,
  body,
});

describe.skipIf(!dbUrl)('the browser must belong to the admin who finishes the sign-in', () => {
  beforeAll(async () => {
    stack = await startStack();
  }, 120_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    for (const cleanup of cleanups.toReversed()) {
      await cleanup();
    }
  });

  test('malm secrets authorize prints a link that an admin finishes in the browser, once', async () => {
    const { scratch, apiKey, origin, provider, log } = fixture();
    await buildCliArtifact(join(scratch, 'cli'));
    const malm = async (...args: string[]) => {
      const done = await promisify(execFile)(
        process.execPath,
        [join(scratch, 'cli/dist/index.js'), '--json', 'secrets', ...args],
        {
          cwd: scratch,
          env: {
            PATH: '',
            HOME: scratch,
            MALM_HOME: join(scratch, 'home'),
            MALM_API_KEY: apiKey,
            MALM_API_ORIGIN: origin,
          },
        },
      ).catch((error: unknown) => error);
      const output: unknown = JSON.parse(childOutputSchema.parse(done).stdout);
      const parsed = cliOutputSchema.safeParse(output);
      expect.assert(parsed.success, JSON.stringify(output));
      return parsed.data.data;
    };
    await writeFile(join(scratch, 'oauth.json'), JSON.stringify(oauthConfig));
    await malm(
      ...['add', 'from-cli', '--use', 'trial', '--destination', mcpOrigin],
      ...['--oauth-config', 'oauth.json'],
    );
    const started = await malm('authorize', 'from-cli');
    expect(await malm('authorize', 'from-cli', '--poll')).toMatchObject({ status: 'pending' });
    // The admin did not start it: an API key did. Any admin of the organization may finish.
    const cookie = await signIn('colleague');
    const finished = await open(String(started['authorization_url']), { cookie });
    expect(answer(finished)).toStrictEqual(authorized);
    const callback = new URL(finished.url);
    expect(callback.origin + callback.pathname).toBe(`${origin}/v1/secrets/oauth/callback`);
    expect(await malm('authorize', 'from-cli', '--poll')).toMatchObject({ status: 'authorized' });
    const replayed = await open(finished.url, { cookie });
    expect(replayed.status).toBe(400);

    const values = [...provider.issued.codes, ...provider.issued.tokens].concat(
      callback.searchParams.get('state') ?? '',
    );
    expect(values.filter((value) => log.join('').includes(value))).toStrictEqual([]);
  }, 60_000);

  test.each(['GET', 'HEAD'])(
    'a browser with no Malm session reaches no provider and changes nothing (%s)',
    async (method) => {
      const { link, stored, before } = await startSignIn(`nobody-${method.toLowerCase()}`);
      const { provider, origin } = fixture();
      const visits = provider.visits.length;
      const opened = await open(link, { method });
      expect(provider.visits.slice(visits)).toStrictEqual([]);
      expect(await stored()).toStrictEqual(before);
      if (method === 'GET') {
        // The sign-in page gets the same link to come back to, which holds no code and no state.
        const signInPage = new URL(opened.url);
        expect(signInPage.origin + signInPage.pathname).toBe(`${origin}/sign-in`);
        expect(signInPage.searchParams.get('redirect')).toBe(link);
        expect(new URL(link).search).toBe('');
      }
      expect(answer(await open(link, { cookie: await signIn('admin') }))).toStrictEqual(authorized);
    },
  );

  test.each(['outsider', 'member'] as const)(
    'the link refuses a signed-in %s before the provider, and still works for the admin',
    async (person) => {
      const { link, stored, before } = await startSignIn(`link-${person}`);
      const visits = fixture().provider.visits.length;
      const opened = await open(link, { cookie: await signIn(person) });
      expect(answer(opened)).toStrictEqual(refused);
      expect(fixture().provider.visits.slice(visits)).toStrictEqual([]);
      expect(await stored()).toStrictEqual(before);
      expect(answer(await open(link, { cookie: await signIn('admin') }))).toStrictEqual(authorized);
    },
  );

  test('the return is refused in every browser but the one that left, before the code is used', async () => {
    const { link, stored, before } = await startSignIn('other-browser');
    const { issued } = fixture().provider;
    const cookie = await signIn('admin');
    const left = await open(link, { cookie, until: issuer });
    const { url: callback } = await open(left.url, { until: `${fixture().origin}/v1/` });
    const tokens = issued.tokens.length;
    const others = ['', await signIn('outsider'), await signIn('member')].concat(
      // Another admin, and the same admin in another browser.
      [await signIn('colleague'), await signIn('admin')],
    );
    for (const other of others) {
      expect(answer(await open(callback, { cookie: other }))).toStrictEqual(refused);
    }
    expect(issued.tokens).toHaveLength(tokens);
    expect(await stored()).toStrictEqual(before);
    expect(answer(await open(callback, { cookie }))).toStrictEqual(authorized);
  });

  test.each(['signed out', 'no longer an admin'])(
    'an admin who is %s before the return is refused',
    async (change) => {
      const { link, stored, before } = await startSignIn(change.replaceAll(' ', '-'));
      const { origin, people, database } = fixture();
      const cookie = await signIn('colleague');
      const left = await open(link, { cookie, until: issuer });
      const { url: callback } = await open(left.url, { until: `${origin}/v1/` });
      const setRole = (role: string) =>
        database.admin.execute(sql`UPDATE auth.member SET role = ${role}
          WHERE organization_id = ${fixture().orgId}
            AND user_id = (SELECT id FROM auth."user" WHERE email = ${people.colleague})`);
      if (change === 'signed out') {
        await fetch(`${origin}/api/auth/sign-out`, { method: 'POST', headers: { cookie, origin } });
      } else {
        await setRole('member');
      }
      const returned = await open(callback, { cookie });
      await setRole('admin');
      expect(answer(returned)).toStrictEqual(refused);
      expect(await stored()).toStrictEqual(before);
    },
  );
});
