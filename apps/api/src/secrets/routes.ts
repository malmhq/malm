import type { FastifyRequest } from 'fastify';
import type { ZodApp } from '../openapi/openapi.ts';
import type { Transaction } from '../database/connection.ts';
import {
  ApiError,
  secretCreateSchema,
  secretListQuerySchema,
  secretListSchema,
  secretMetadataSchema,
  secretOAuthStartReceiptSchema,
  secretParamsSchema,
  secretReplaceSchema,
  secretChangeSchema,
  secretOAuthStartSchema,
} from '@malm/contracts';
import type { evaluationRoutes } from '../evals/definitions/routes.ts';
import type { SecretCipher } from './encryption.ts';
import { createSecret, changeSecret, readSecret, secretMetadata } from './service.ts';
import { listSecrets } from './list.ts';
import { secretOAuth } from './oauth.ts';
import type { OAuthActor } from './oauth-consent.ts';
import { secretChanged } from './oauth-errors.ts';
import { opencodeGoSignInRoutes } from './opencode-go-sign-in-routes.ts';

type Tenant = Parameters<typeof evaluationRoutes>[1];
type SecretRouteOptions = {
  cipher?: SecretCipher | undefined;
  redirectUri?: string | undefined;
  actor?: ((request: FastifyRequest) => OAuthActor | undefined) | undefined;
};
const root = '/v1/orgs/:orgId/secrets';

const oauthRoutes = (
  api: ZodApp,
  tenant: Tenant,
  {
    redirectUri,
    actor,
    requireCipher,
  }: Omit<SecretRouteOptions, 'cipher'> & {
    requireCipher: () => SecretCipher;
  },
) => {
  for (const action of ['authorize', 'poll'] as const) {
    api.post(
      `${root}/:secretId/oauth/${action}`,
      {
        config: { access: 'organization_admin' },
        schema: {
          summary:
            action === 'authorize'
              ? 'Start the OAuth authorization of a secret.'
              : 'Poll the OAuth authorization of a secret.',
          body: secretOAuthStartSchema,
          ...(action === 'authorize' ? { response: { 200: secretOAuthStartReceiptSchema } } : {}),
        },
      },
      async (request) => {
        const { expected_revision } = request.body;
        const id = secretParamsSchema.parse(request.params).secretId;
        // Read and revision-check in one short transaction, then call the
        // provider with no transaction open before persisting in a second one.
        const row = await tenant(request, async (db, org) => {
          const row = await readSecret(db, org.id, id);
          if (row.revision !== expected_revision) {
            throw secretChanged('The secret revision changed. Read metadata before authorizing.');
          }
          return row;
        });
        const service = secretOAuth(requireCipher(), redirectUri);
        const write = <T>(work: (tx: Transaction, org: { id: string }) => Promise<T>) =>
          tenant(request, work);
        return action === 'authorize'
          ? service.start(write, row, actor?.(request))
          : service.complete(write, row);
      },
    );
  }
};

const changeRoutes = (api: ZodApp, tenant: Tenant, requireCipher: () => SecretCipher) => {
  const changeSecretRoute = (
    request: FastifyRequest,
    input: Parameters<typeof changeSecret>[1]['input'],
    replacing: boolean,
  ) => {
    const id = secretParamsSchema.parse(request.params).secretId;
    return tenant(request, (db, org) =>
      changeSecret(db, { orgId: org.id, id, input, replacing, cipher: requireCipher() }),
    );
  };
  api.put(
    `${root}/:secretId`,
    {
      config: { access: 'organization_admin' },
      schema: {
        summary: 'Replace a secret.',
        body: secretReplaceSchema,
        response: { 200: secretMetadataSchema },
      },
    },
    (request) => changeSecretRoute(request, request.body, true),
  );
  api.delete(
    `${root}/:secretId`,
    {
      config: { access: 'organization_admin' },
      schema: {
        summary: 'Disable a secret.',
        body: secretChangeSchema,
        response: { 200: secretMetadataSchema },
      },
    },
    (request) => changeSecretRoute(request, request.body, false),
  );
};

export const secretRoutes = (
  api: ZodApp,
  tenant: Tenant,
  { cipher, redirectUri, actor }: SecretRouteOptions,
) => {
  const requireCipher = () => {
    if (!cipher) {
      throw new ApiError({
        status: 503,
        code: 'SECRET_UNAVAILABLE',
        message:
          'Customer secrets are not configured. Ask the operator to mount the protected encryption key file.',
      });
    }
    return cipher;
  };
  api.get(
    root,
    {
      config: { access: 'organization' },
      schema: {
        summary: 'List secrets.',
        querystring: secretListQuerySchema,
        response: { 200: secretListSchema },
      },
    },
    (request) =>
      tenant(request, (db, org) =>
        listSecrets(db, org.id, secretListQuerySchema.parse(request.query).include),
      ),
  );
  api.get(
    `${root}/:secretId`,
    {
      config: { access: 'organization' },
      schema: { summary: 'Read a secret.', response: { 200: secretMetadataSchema } },
    },
    (request) =>
      tenant(request, async (db, org) =>
        secretMetadata(
          await readSecret(db, org.id, secretParamsSchema.parse(request.params).secretId),
        ),
      ),
  );
  api.post(
    root,
    {
      config: { access: 'organization_admin' },
      schema: {
        summary: 'Create a secret.',
        body: secretCreateSchema,
        response: { 201: secretMetadataSchema },
      },
    },
    async (request, reply) => {
      const input = request.body;
      const result = await tenant(request, (db, org) =>
        createSecret(db, { orgId: org.id, input, cipher: requireCipher() }),
      );
      return reply.code(201).send(result);
    },
  );
  changeRoutes(api, tenant, requireCipher);
  opencodeGoSignInRoutes(api, tenant, { cipher, actor });
  oauthRoutes(api, tenant, { redirectUri, actor, requireCipher });
};
