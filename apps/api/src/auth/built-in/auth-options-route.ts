import { authOptionsSchema } from '@malm/contracts';
import type { ZodApp } from '../../openapi/openapi.ts';
import type { PageSocial } from './social-page.ts';

/** The web app's sign-in screen reads this to decide which buttons and which flow to show. */
export const authOptionsRoute = (
  publicApi: ZodApp,
  builtInAuth: { social?: PageSocial; emailCode?: boolean },
) => {
  publicApi.get(
    '/v1/public/auth-options',
    {
      config: { access: 'public' },
      schema: {
        summary: 'Read which sign-in methods this server offers.',
        response: { 200: authOptionsSchema },
      },
    },
    () => ({
      providers: builtInAuth.social?.providers ?? [],
      emailCode: builtInAuth.emailCode === true,
    }),
  );
};
