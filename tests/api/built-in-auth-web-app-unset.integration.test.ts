import { expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  origin,
  suffix,
  post,
  cookieHeader,
  resetRateLimits,
  signUpAs,
  createOrganizationFor,
  webAppOrigin,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

test.skipIf(!dbUrl)(
  'without a web app origin /v1 refuses the session cookie and sends no CORS header',
  async () => {
    const user = await signUpAs(`web-app-unset-${suffix}@example.test`, 'unset');
    const organization = await createOrganizationFor(
      user.user.id,
      `Found230 Unset ${suffix}`,
      `found230-unset-${suffix}`,
    );
    await resetRateLimits();
    const signedIn = await post('sign-in/email', {
      email: user.user.email,
      password: 'correct horse battery staple',
    });
    expect({ status: signedIn.status }).toStrictEqual({ status: 200 });
    expect(signedIn.cookies.some((cookie) => /Domain=/iu.test(cookie))).toBe(false);
    const response = await fetch(`${origin}/v1/orgs/${organization.id}/evaluations`, {
      headers: { cookie: cookieHeader(signedIn.cookies), origin: webAppOrigin },
    });
    expect({
      status: response.status,
      allowOrigin: response.headers.get('access-control-allow-origin'),
    }).toStrictEqual({ status: 401, allowOrigin: null });
    const refused = await post(
      'sign-in/email',
      { email: user.user.email, password: 'correct horse battery staple' },
      { origin: webAppOrigin },
    );
    expect({ status: refused.status }).toStrictEqual({ status: 403 });
  },
);
