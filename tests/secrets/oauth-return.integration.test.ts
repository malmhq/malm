/** What the API checks when the provider sends a browser back with a code. */
import { sql } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { credentialsPayloadSchema } from '../../apps/api/src/secrets/secrets.schema.ts';
import { secretCipher } from '../../apps/api/src/secrets/encryption.ts';
import { decodeCallbackState, sealCallbackState } from '../../apps/api/src/secrets/oauth-state.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  answer,
  approve,
  authorized,
  fixture,
  keyring,
  notCompleted,
  open,
  refused,
  setAdminRole,
  signIn,
  startSignIn,
  useSignInStack,
} from './oauth-sign-in.fixture.ts';

const cipher = secretCipher(keyring);
const ended = { error: { code: 'SECRET_CONSENT_EXPIRED' } };

/** The same return address with one field of its sealed state changed. */
const withState = (callback: string, change: object) => {
  const url = new URL(callback);
  const state = decodeCallbackState(cipher, url.searchParams.get('state') ?? '');
  url.searchParams.set('state', sealCallbackState(cipher, { ...state, ...change }));
  return url.href;
};

describe.skipIf(!dbUrl)('the return needs the browser that left', () => {
  useSignInStack();

  test.each(['no session', 'outsider', 'member', 'another admin', 'the same admin elsewhere'])(
    'a return in another browser (%s) ends the sign-in, for the browser that left too',
    async (other) => {
      const { link, authorize, poll } = await startSignIn(other.replaceAll(' ', '-'));
      const { issued } = fixture().provider;
      const cookies: Record<string, () => Promise<string>> = {
        outsider: () => signIn('outsider'),
        member: () => signIn('member'),
        'another admin': () => signIn('colleague'),
        'the same admin elsewhere': () => signIn('admin'),
      };
      const cookie = await signIn('admin');
      const callback = await approve(link, cookie);
      const tokens = issued.tokens.length;
      const returned = await open(callback, { cookie: (await cookies[other]?.()) ?? '' });
      expect(answer(returned)).toStrictEqual(notCompleted);
      expect(await poll()).toMatchObject(ended);
      // The address still holds an unused code: the browser that left cannot use it either.
      expect(answer(await open(callback, { cookie }))).toStrictEqual(notCompleted);
      expect(issued.tokens).toHaveLength(tokens);
      const again = await authorize();
      expect(answer(await open(again.authorization_url ?? '', { cookie }))).toStrictEqual(
        authorized,
      );
    },
  );

  test.each(['signed out', 'expired', 'no longer an admin'])(
    'an admin whose session is %s at the return is refused, and the sign-in ends',
    async (change) => {
      const { link, poll } = await startSignIn(`return-${change.replaceAll(' ', '-')}`);
      const { origin, people, database, provider } = fixture();
      const cookie = await signIn('admin');
      const callback = await approve(link, cookie);
      const tokens = provider.issued.tokens.length;
      const changes: Record<string, () => Promise<unknown>> = {
        'signed out': () =>
          fetch(`${origin}/api/auth/sign-out`, { method: 'POST', headers: { cookie, origin } }),
        expired: () =>
          database.admin
            .execute(sql`UPDATE auth.session SET expires_at = now() - interval '1 second'
            WHERE user_id = (SELECT id FROM auth."user" WHERE email = ${people.admin})`),
        'no longer an admin': () => setAdminRole('member'),
      };
      await changes[change]?.();
      const returned = await open(callback, { cookie });
      await setAdminRole('owner');
      expect(answer(returned)).toStrictEqual(notCompleted);
      expect(await poll()).toMatchObject(ended);
      expect(provider.issued.tokens).toHaveLength(tokens);
    },
  );

  test.each([
    ['expired', () => ({ expires_at: Date.now() - 1 })],
    ['made for another revision of the secret', () => ({ revision: 2 })],
    ['made for another sign-in', () => ({ nonce: 'another' })],
  ])('a state that is %s does not finish the sign-in', async (name, change) => {
    const { link, stored } = await startSignIn(`state-${name.replaceAll(' ', '-')}`);
    const { issued } = fixture().provider;
    const cookie = await signIn('admin');
    const callback = await approve(link, cookie);
    const tokens = issued.tokens.length;
    expect(answer(await open(withState(callback, change()), { cookie }))).toStrictEqual(
      notCompleted,
    );
    expect(issued.tokens).toHaveLength(tokens);
    expect(await stored()).toMatchObject({ check_status: 'not-checked' });
  });

  test('an old return in another browser does not end a newer sign-in of the same secret', async () => {
    const { link, authorize } = await startSignIn('newer');
    const cookie = await signIn('admin');
    const old = await approve(link, cookie);
    const newer = await authorize();
    expect(answer(await open(old, { cookie: await signIn('colleague') }))).toStrictEqual(
      notCompleted,
    );
    expect(answer(await open(newer.authorization_url ?? '', { cookie }))).toStrictEqual(authorized);
  });

  test('a state made for another admin, in their own browser, does not finish the sign-in', async () => {
    const { link, stored } = await startSignIn('saved-person');
    const { database, people, provider } = fixture();
    const callback = await approve(link, await signIn('admin'));
    const cookie = await signIn('colleague');
    const { rows } = await database.admin.execute(
      sql`SELECT id, user_id FROM auth.session WHERE user_id =
        (SELECT id FROM auth."user" WHERE email = ${people.colleague}) ORDER BY created_at DESC LIMIT 1`,
    );
    const theirs = { user_id: rows[0]?.['user_id'], session_id: rows[0]?.['id'] };
    const tokens = provider.issued.tokens.length;
    expect(answer(await open(withState(callback, theirs), { cookie }))).toStrictEqual(notCompleted);
    expect(provider.issued.tokens).toHaveLength(tokens);
    expect(await stored()).toMatchObject({ check_status: 'not-checked' });
  });

  test('a pending sign-in that is over opens no provider and accepts no return', async () => {
    const { id, link } = await startSignIn('over');
    const { database, orgId, provider } = fixture();
    const cookie = await signIn('admin');
    const callback = await approve(link, cookie);
    const scope = { org_id: orgId, id, revision: 1 };
    const { rows } = await database.admin.execute(
      sql`SELECT key_id, encrypted_token FROM malm.secrets WHERE id = ${id}`,
    );
    const row = { key_id: String(rows[0]?.['key_id']), encrypted_token: '', ...scope };
    row.encrypted_token = String(rows[0]?.['encrypted_token']);
    const payload = credentialsPayloadSchema.parse(JSON.parse(cipher.decrypt(row)));
    expect.assert(payload.oauth?.session);
    payload.oauth.session.expires_at = Date.now() - 1;
    const { encrypted_token } = cipher.encrypt(JSON.stringify(payload), scope);
    await database.admin.execute(
      sql`UPDATE malm.secrets SET encrypted_token = ${encrypted_token} WHERE id = ${id}`,
    );
    const visits = provider.visits.length;
    for (const address of [link, callback]) {
      expect(answer(await open(address, { cookie }))).toStrictEqual(notCompleted);
    }
    expect(provider.visits.slice(visits)).toStrictEqual([]);
  });

  test('only the cookie says whose browser it is', async () => {
    const { link } = await startSignIn('cookie-only');
    const token = (await signIn('admin')).split('=')[1] ?? '';
    for (const bearer of [token, decodeURIComponent(token)]) {
      const response = await fetch(link, {
        redirect: 'manual',
        headers: { cookie: await signIn('member'), authorization: `Bearer ${bearer}` },
      });
      expect({ status: response.status, body: await response.text() }).toStrictEqual(refused);
    }
  });

  test('no page of the sign-in is stored, sends its address on or can be framed', async () => {
    const { link } = await startSignIn('headers');
    const cookie = await signIn('admin');
    const callback = await approve(link, cookie);
    const pages = [
      { url: link, cookie: '', status: 302 },
      { url: link, cookie, status: 302 },
      { url: link, cookie: await signIn('member'), status: 403 },
      { url: callback, cookie, status: 200 },
      { url: callback, cookie, status: 400 },
    ];
    for (const page of pages) {
      const { status, headers } = await fetch(page.url, {
        redirect: 'manual',
        headers: { cookie: page.cookie },
      });
      expect({
        status,
        cache: headers.get('cache-control'),
        referrer: headers.get('referrer-policy'),
        policy: headers.get('content-security-policy'),
      }).toStrictEqual({
        status: page.status,
        cache: 'no-store',
        referrer: 'no-referrer',
        policy: "default-src 'none'; frame-ancestors 'none'",
      });
    }
  });
});
