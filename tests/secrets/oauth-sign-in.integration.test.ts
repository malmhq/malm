/** The documented MCP sign-in on a local server, from the built CLI to the provider. */
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'drizzle-orm';
import { describe, expect, test, vi } from 'vitest';
import { buildCliArtifact } from '../../apps/cli/build.ts';
import { pageInvitationSchema } from '../api/built-in-auth.schema.ts';
import { childOutputSchema } from '../cli/named-server.schema.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { mcpOrigin } from './oauth-provider.fixture.ts';
import {
  addSecret,
  answer,
  approve,
  authorized,
  fixture,
  notCompleted,
  oauthConfig,
  open,
  refused,
  setAdminRole,
  signIn,
  startSignIn,
  useSignInStack,
} from './oauth-sign-in.fixture.ts';
import { cliOutputSchema } from './oauth-sign-in.schema.ts';

/** An invitation to be an admin, sent by `admin` and accepted by `newcomer`, as the web app does it. */
const inviteNewcomer = async () => {
  const { origin, orgId, people } = fixture();
  const call = async (cookie: string, action: string, body: object) => {
    const response = await fetch(`${origin}/api/auth/organization/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, cookie },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(200);
    return response.json();
  };
  const invited = await call(await signIn('admin'), 'invite-member', {
    organizationId: orgId,
    email: people.newcomer,
    role: 'admin',
  });
  const cookie = await signIn('newcomer');
  const { id } = pageInvitationSchema.parse(invited);
  await call(cookie, 'accept-invitation', { invitationId: id });
  return cookie;
};

describe.skipIf(!dbUrl)('only the admin who started a sign-in can finish it', () => {
  useSignInStack();

  test('malm secrets authorize prints a link that its admin finishes in the browser, once', async () => {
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
    // The CLI used an API key: the admin who created the key is the one who started it.
    const cookie = await signIn('admin');
    const finished = await open(String(started['authorization_url']), { cookie });
    expect(answer(finished)).toStrictEqual(authorized);
    const callback = new URL(finished.url);
    expect(callback.origin + callback.pathname).toBe(`${origin}/v1/secrets/oauth/callback`);
    expect(await malm('authorize', 'from-cli', '--poll')).toMatchObject({ status: 'authorized' });
    expect(answer(await open(finished.url, { cookie }))).toStrictEqual(notCompleted);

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

  test.each(['outsider', 'member', 'another admin', 'an admin who just joined'])(
    'the link refuses %s before the provider, and still works for the admin who started it',
    async (person) => {
      const { link, stored, before } = await startSignIn(`link-${person.replaceAll(' ', '-')}`);
      const cookies: Record<string, () => Promise<string>> = {
        outsider: () => signIn('outsider'),
        member: () => signIn('member'),
        'another admin': () => signIn('colleague'),
        'an admin who just joined': inviteNewcomer,
      };
      const cookie = await cookies[person]?.();
      expect.assert(cookie);
      const visits = fixture().provider.visits.length;
      const opened = await open(link, { cookie });
      expect(answer(opened)).toStrictEqual(refused);
      expect(fixture().provider.visits.slice(visits)).toStrictEqual([]);
      expect(await stored()).toStrictEqual(before);
      expect(answer(await open(link, { cookie: await signIn('admin') }))).toStrictEqual(authorized);
    },
  );

  test('the link refuses the person who started it once they are no longer an admin', async () => {
    const { link, stored, before } = await startSignIn('demoted');
    const cookie = await signIn('admin');
    await setAdminRole('member');
    const opened = await open(link, { cookie });
    await setAdminRole('owner');
    expect(answer(opened)).toStrictEqual(refused);
    expect(await stored()).toStrictEqual(before);
  });

  test('an API key with no recorded creator cannot start a browser sign-in', async () => {
    const { database, orgId, provider } = fixture();
    const { authorize } = await addSecret('no-creator');
    const { rows } = await database.admin.execute(
      sql`SELECT metadata FROM auth.apikey WHERE reference_id = ${orgId}`,
    );
    const setCreator = (metadata: unknown) =>
      database.admin.execute(
        sql`UPDATE auth.apikey SET metadata = ${metadata} WHERE reference_id = ${orgId}`,
      );
    const visits = provider.visits.length;
    await setCreator(null);
    const started = await authorize();
    await setCreator(rows[0]?.['metadata']);
    expect(started.error).toStrictEqual({ code: 'ORG_ADMIN_REQUIRED' });
    expect(provider.visits.slice(visits)).toStrictEqual([]);
    expect(await authorize()).toMatchObject({ status: 'pending' });
  });

  test('no trace holds a code, a state or a token', async () => {
    const { origin, provider, traces } = fixture();
    const { link, authorize } = await startSignIn('traced');
    await open(link);
    const cookie = await signIn('admin');
    const ended = await approve(link, cookie);
    await open(ended, { cookie: await signIn('colleague') });
    const again = await authorize();
    const finished = await open(again.authorization_url ?? '', { cookie });
    expect(answer(finished)).toStrictEqual(authorized);
    // The same spans cover the other addresses that carry a one-time value.
    const others = [
      '/reset-password?token=one-time-1',
      '/api/auth/callback/google?code=one-time-2',
    ];
    for (const path of others.concat('/last-request')) {
      await fetch(origin + path, { redirect: 'manual' });
    }
    await vi.waitFor(
      () => {
        expect(traces.join('')).toContain('/last-request');
      },
      { timeout: 20_000, interval: 200 },
    );
    const exported = traces.join('');
    expect(exported).toContain('/v1/secrets/oauth/callback');
    expect(exported).toContain('/v1/orgs/:orgId/secrets/:secretId/oauth/consent');
    const states = [ended, finished.url].map((url) => new URL(url).searchParams.get('state') ?? '');
    const values = [...provider.issued.codes, ...provider.issued.tokens, ...states].concat(
      'one-time-1',
      'one-time-2',
    );
    expect(values.filter((value) => exported.includes(value))).toStrictEqual([]);
  }, 60_000);
});
