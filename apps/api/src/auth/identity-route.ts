import type { ZodApp } from '../openapi/openapi.ts';
import { accountIdentitySchema } from '@malm/contracts';
import type { Database } from '../database/connection.ts';
import { inOrganization } from '../database/client.ts';
import type { RequestContext } from '../request-handling/request-context.ts';
import { orgAuthRequired } from './auth-errors.ts';

export const identityRoute = (
  publicApi: ZodApp,
  { principals }: Pick<RequestContext, 'principals'>,
  options: { pool: Database; userIdentity: (userId: string) => Promise<{ email?: string }> },
) => {
  publicApi.get(
    '/v1/me',
    {
      config: { access: 'identity' },
      schema: { summary: 'Read the caller identity.', response: { 200: accountIdentitySchema } },
    },
    async (request) => {
      const principal = principals.get(request);
      if (!principal) {
        throw orgAuthRequired();
      }
      const org = await inOrganization(options.pool, principal, (_client, org) =>
        Promise.resolve(org),
      );
      const actor = principal.actor;
      const organization = {
        ...org,
        ...(principal.organization_name ? { name: principal.organization_name } : {}),
      };
      if (actor.kind === 'api-key') {
        return accountIdentitySchema.parse({ actor, organization });
      }
      const identity = {
        actor,
        organization,
        role: principal.oauth_role,
        member_role: principal.member_role,
      };
      if (request.headers['malm-identity-details'] !== '1') {
        return accountIdentitySchema.parse(identity);
      }
      // The email lookup is opt-in and runs after the tenant transaction: older strict
      // CLI parsers reject the extra fields they never requested.
      const user = await options.userIdentity(actor.id).catch(() => ({}));
      return accountIdentitySchema.parse({ ...identity, ...user });
    },
  );
};
