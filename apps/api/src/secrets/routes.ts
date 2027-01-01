import type { FastifyRequest } from 'fastify';
import type { ZodApp } from '../openapi/openapi.ts';
import type { Transaction } from '../database/connection.ts';
import {
  ApiError,
  secretCreateSchema,
  secretListSchema,
  secretMetadataSchema,
  secretOAuthStartReceiptSchema,
  secretParamsSchema,
  secretReplaceSchema,
  secretChangeSchema,
  secretOAuthStartSchema,
} from '@malm/contracts';
import {
  aiProviderListSchema,
  aiProviderParamsSchema,
  aiProviderSchema,
} from '@malm/eval-contracts';
import { disconnectAiProvider, listAiProviders } from './ai-providers.ts';
import type { evaluationRoutes } from '../evals/definitions/routes.ts';
import type { SecretCipher } from './encryption.ts';
import type { ClaudeClient } from './claude-client.schema.ts';
import { createSecret, changeSecret, readSecret, listSecrets } from './service.ts';
import { requireAddresses } from './addresses.ts';
import { secretMetadata } from './metadata.ts';
import { secretOAuth } from './oauth.ts';
import { secretChanged } from './oauth-errors.ts';
import { planSignInRoutes } from './plan-sign-in-routes.ts';

type Tenant = Parameters<typeof evaluationRoutes>[1];
type SecretRouteOptions = {
  cipher?: SecretCipher | undefined;
  redirectUri?: string | undefined;
  claudeClient?: ClaudeClient | undefined;
  /** The person behind a request: the signed-in user, or the creator of its API key. */
  userOf: (request: FastifyRequest) => Promise<string | undefined>;
};
const root = '/v1/orgs/:orgId/secrets';

const oauthRoutes = (
  api: ZodApp,
  tenant: Tenant,
  {
    redirectUri,
    requireCipher,
    userOf,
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
          ? service.start(write, row, await userOf(request))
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

const aiProviderRoutes = (
  api: ZodApp,
  tenant: Tenant,
  { requireCipher, claudeSignIn }: { requireCipher: () => SecretCipher; claudeSignIn: boolean },
) => {
  const providers = '/v1/orgs/:orgId/ai-providers';
  api.get(
    providers,
    {
      config: { access: 'organization' },
      schema: { summary: 'List AI providers.', response: { 200: aiProviderListSchema } },
    },
    (request) =>
      tenant(request, async (db, org) => ({
        ...(await listAiProviders(db, org.id)),
        claude_sign_in: claudeSignIn,
      })),
  );
  api.delete(
    `${providers}/:providerId`,
    {
      config: { access: 'organization_admin' },
      schema: {
        summary: 'Disconnect an AI provider, disabling its plan login and API key.',
        response: { 200: aiProviderSchema },
      },
    },
    (request) => {
      const { providerId } = aiProviderParamsSchema.parse(request.params);
      return tenant(request, (db, org) =>
        disconnectAiProvider(db, { orgId: org.id, providerId, cipher: requireCipher() }),
      );
    },
  );
};

export const secretRoutes = (
  api: ZodApp,
  tenant: Tenant,
  { cipher, redirectUri, claudeClient, userOf }: SecretRouteOptions,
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
      schema: { summary: 'List secrets.', response: { 200: secretListSchema } },
    },
    (request) => tenant(request, (db, org) => listSecrets(db, org.id)),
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
      preValidation: (request, _reply, done) => {
        requireAddresses(request.body);
        done();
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
  aiProviderRoutes(api, tenant, { requireCipher, claudeSignIn: claudeClient !== undefined });
  planSignInRoutes(api, tenant, { cipher, claudeClient });
  oauthRoutes(api, tenant, { redirectUri, requireCipher, userOf });
};
