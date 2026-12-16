import type { FastifyRequest } from 'fastify';
import { ApiError, type Actor, type Organization } from '@malm/contracts';
import type { Database, Transaction } from '../database/connection.ts';
import { inOrganization, inOrganizationWrite } from '../database/client.ts';
import type { createTelemetry } from '../observability/telemetry.ts';
import { orgParamsSchema, routeAccessSchema } from './request.schema.ts';
import type { RequestContext } from './request-context.ts';

/** Run route work in the authenticated principal's organization transaction. */
export const tenantScope =
  (pool: Database, telemetry: ReturnType<typeof createTelemetry>, context: RequestContext) =>
  async <T>(
    request: FastifyRequest,
    work: (client: Transaction, org: Organization, actor: Actor) => Promise<T>,
  ): Promise<T> => {
    const principal = context.principals.get(request);
    if (!principal) {
      throw new ApiError({
        status: 401,
        code: 'ORG_AUTH_REQUIRED',
        message: 'An organization API key is required.',
      });
    }
    return telemetry.run('database.organization', context.spans.get(request)?.span, () =>
      (request.method === 'GET' ? inOrganization : inOrganizationWrite)(
        pool,
        principal,
        async (client, org) => {
          const params = orgParamsSchema.parse(request.params);
          if (params.orgId !== org.id) {
            throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Resource not found.' });
          }
          if (
            routeAccessSchema.parse(request.routeOptions.config).access === 'organization_admin' &&
            principal.oauth_role &&
            principal.oauth_role !== 'org:admin'
          ) {
            throw new ApiError({
              status: 403,
              code: 'ORG_ADMIN_REQUIRED',
              message: 'An organization admin must perform this action.',
            });
          }
          return work(client, org, principal.actor);
        },
      ),
    );
  };
