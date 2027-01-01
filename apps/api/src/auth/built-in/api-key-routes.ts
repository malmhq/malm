import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import {
  apiKeyCreateSchema,
  apiKeyCreatedSchema,
  apiKeyListSchema,
  apiKeyParamsSchema,
} from '@malm/contracts';
import type {
  Actor,
  ActorPrincipal,
  ApiKeyCreated,
  ApiKeyList,
  Organization,
} from '@malm/contracts';
import type { Transaction } from '../../database/connection.ts';
import type { ZodApp } from '../../openapi/openapi.ts';
import { emptyResponseSchema } from '../../openapi/openapi.schema.ts';
import { orgAdminRequired } from '../auth-errors.ts';

/** The request principal fields the guard needs to tell a user from a key. */
export type ApiKeyRequestPrincipal = ActorPrincipal & {
  oauth_role?: string;
};

/** Server-side key management from `createBuiltInAuth`. */
export type OrganizationApiKeys = {
  create: (
    organizationId: string,
    userId: string,
    key: z.input<typeof apiKeyCreateSchema>,
  ) => Promise<ApiKeyCreated>;
  list: (organizationId: string) => Promise<ApiKeyList>;
  revoke: (organizationId: string, keyId: string) => Promise<void>;
  /** The id of the user who created a key; undefined when it was not recorded. */
  creator: (keyId: string) => Promise<string | undefined>;
};

/**
 * Product API routes for organization API keys. Built-in only: the routes are
 * registered only when built-in identity is configured. Any signed-in member
 * lists keys; only an admin creates or revokes them. An organization API key
 * principal carries no `oauth_role`, so it can do none of the three.
 */
export const organizationApiKeyRoutes = (
  api: ZodApp,
  options: {
    withTenant: <T>(
      request: FastifyRequest,
      work: (client: Transaction, org: Organization, actor: Actor) => Promise<T>,
    ) => Promise<T>;
    manage: OrganizationApiKeys;
    principalOf: (request: FastifyRequest) => ApiKeyRequestPrincipal | undefined;
  },
) => {
  const { withTenant, manage, principalOf } = options;
  const root = '/v1/orgs/:orgId/api-keys';

  /** The signed-in user behind the caller; an API key is refused. */
  const requireSignedIn = (request: FastifyRequest) => {
    const principal = principalOf(request);
    if (!principal?.oauth_role) {
      throw orgAdminRequired('Only a signed-in organization admin can manage API keys.');
    }
    return principal;
  };

  /** The built-in user id behind the caller, after every admin check passes. */
  const requireBuiltInAdmin = (request: FastifyRequest): string => {
    const principal = requireSignedIn(request);
    if (principal.oauth_role !== 'org:admin') {
      throw orgAdminRequired();
    }
    return principal.actor.id;
  };

  api.post(
    root,
    {
      config: { access: 'organization_admin' },
      schema: {
        summary: 'Create an organization API key.',
        body: apiKeyCreateSchema,
        response: { 201: apiKeyCreatedSchema },
      },
    },
    async (request, reply) => {
      const userId = requireBuiltInAdmin(request);
      const created = await withTenant(request, (_client, org) =>
        manage.create(org.id, userId, request.body),
      );
      return reply.code(201).send(created);
    },
  );

  api.get(
    root,
    {
      config: { access: 'organization' },
      schema: { summary: 'List organization API keys.', response: { 200: apiKeyListSchema } },
    },
    async (request) => {
      requireSignedIn(request);
      return withTenant(request, (_client, org) => manage.list(org.id));
    },
  );

  api.delete(
    `${root}/:keyId`,
    {
      config: { access: 'organization_admin' },
      schema: {
        summary: 'Revoke an organization API key.',
        response: { 204: emptyResponseSchema },
      },
    },
    async (request, reply) => {
      requireBuiltInAdmin(request);
      const { keyId } = apiKeyParamsSchema.parse(request.params);
      await withTenant(request, (_client, org) => manage.revoke(org.id, keyId));
      return reply.code(204).send();
    },
  );
};
