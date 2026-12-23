import { expect, test } from 'vitest';
import { v4 as uuid } from 'uuid';
import { apiErrorResponseSchema } from '@malm/contracts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  baseUrl,
  origin,
  suffix,
  post,
  cookieHeader,
  resetRateLimits,
  signUpAs,
  createOrganizationFor,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer({ ownOrigin: 'served' });

test.skipIf(!dbUrl)(
  'a server that serves the web app takes the session cookie on /v1 from its own origin, over http',
  async () => {
    const user = await signUpAs(`own-origin-${suffix}@example.test`, 'own');
    const organization = await createOrganizationFor(
      user.user.id,
      `Own Origin ${suffix}`,
      `own-origin-${suffix}`,
    );
    await resetRateLimits();
    const signedIn = await post(
      'sign-in/email',
      { email: user.user.email, password: 'correct horse battery staple' },
      { origin: baseUrl },
    );
    expect({ status: signedIn.status }).toStrictEqual({ status: 200 });
    // Plain http must not get a Secure cookie the browser would drop.
    expect(signedIn.cookies.some((cookie) => /;\s*Secure/iu.test(cookie))).toBe(false);
    const cookie = cookieHeader(signedIn.cookies);
    const page = await fetch(`${origin}/evaluations`);
    const config = await fetch(`${origin}/config.json`);
    // A reset link opens the app here too: no redirect.
    const reset = await fetch(`${origin}/reset-password?token=sent-before`);
    expect({ status: reset.status, html: await reset.text() }).toStrictEqual({
      status: 200,
      html: '<div id="root"></div>',
    });
    expect({
      page: page.status,
      html: await page.text(),
      config: await config.json(),
    }).toStrictEqual({ page: 200, html: '<div id="root"></div>', config: {} });

    const list = await fetch(`${origin}/v1/orgs/${organization.id}/executions`, {
      headers: { cookie, origin: baseUrl },
    });
    expect({
      status: list.status,
      allowOrigin: list.headers.get('access-control-allow-origin'),
    }).toStrictEqual({ status: 200, allowOrigin: null });

    const cancel = `${origin}/v1/orgs/${organization.id}/executions/${uuid()}/cancel`;
    const own = await fetch(cancel, { method: 'POST', headers: { cookie, origin: baseUrl } });
    expect({ status: own.status }).toStrictEqual({ status: 404 });
    for (const foreign of [undefined, 'https://evil.example', 'https://app.example.test']) {
      const refused = await fetch(cancel, {
        method: 'POST',
        headers: { cookie, ...(foreign ? { origin: foreign } : {}) },
      });
      expect({
        status: refused.status,
        code: apiErrorResponseSchema.parse(await refused.json()).error.code,
      }).toStrictEqual({ status: 403, code: 'ORIGIN_NOT_ALLOWED' });
    }
  },
);
