import { expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  suffix,
  signUpAs,
  goodSignIn,
  pageRequest,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

test.skipIf(!dbUrl)(
  'with no mail server, password sign-in works and no code route exists',
  async () => {
    const email = `code-off-${suffix}@example.test`;
    await signUpAs(email, 'code-off');
    expect((await goodSignIn(email)).status).toBe(200);
    const routes = await Promise.all(
      ['/api/auth/email-otp/send-verification-otp', '/api/auth/sign-in/email-otp'].map(
        async (path) =>
          (
            await pageRequest(path, {
              method: 'POST',
              body: { email, otp: '123456', type: 'sign-in' },
            })
          ).status,
      ),
    );
    expect(routes).toStrictEqual([404, 404]);
  },
);
