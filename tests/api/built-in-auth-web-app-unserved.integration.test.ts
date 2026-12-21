import { expect, test } from 'vitest';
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

useBuiltInAuthServer({ ownOrigin: 'unserved' });

test.skipIf(!dbUrl)(
  'without a served web app or WEB_APP_ORIGIN, /v1 ignores the session cookie even from its own origin',
  async () => {
    const user = await signUpAs(`unserved-${suffix}@example.test`, 'unserved');
    const organization = await createOrganizationFor(
      user.user.id,
      `Unserved ${suffix}`,
      `unserved-${suffix}`,
    );
    await resetRateLimits();
    const signedIn = await post(
      'sign-in/email',
      { email: user.user.email, password: 'correct horse battery staple' },
      { origin: baseUrl },
    );
    expect({ status: signedIn.status }).toStrictEqual({ status: 200 });
    const response = await fetch(`${origin}/v1/orgs/${organization.id}/executions`, {
      headers: { cookie: cookieHeader(signedIn.cookies), origin: baseUrl },
    });
    expect({ status: response.status }).toStrictEqual({ status: 401 });
  },
);
