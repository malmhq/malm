import { authOptionsSchema } from '@malm/contracts';
import type { ZodApp } from '../../openapi/openapi.ts';
import type { PageSocial } from './social-page.ts';

/** The web app reads this: which sign-in buttons and flow to show, and whether to show Billing. */
export const authOptionsRoute = (
  publicApi: ZodApp,
  builtInAuth: { social?: PageSocial; emailCode?: boolean },
  isBillingEnabled: () => boolean | Promise<boolean>,
) => {
  publicApi.get(
    '/v1/public/auth-options',
    {
      config: { access: 'public' },
      schema: {
        summary: 'Read which sign-in methods and web app pages this server offers.',
        response: { 200: authOptionsSchema },
      },
    },
    async () => ({
      providers: builtInAuth.social?.providers ?? [],
      emailCode: builtInAuth.emailCode === true,
      billing: await isBillingEnabled(),
    }),
  );
};
