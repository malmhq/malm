import type { FastifyRequest } from 'fastify';
import {
  ApiError,
  planSignInParamsSchema,
  planSignInSchema,
  planSignInStartSchema,
  planSignInStatusSchema,
} from '@malm/contracts';
import type { ZodApp } from '../openapi/openapi.ts';
import type { evaluationRoutes } from '../evals/definitions/routes.ts';
import type { SecretCipher } from './encryption.ts';
import type { OAuthActor } from './oauth-consent.ts';
import { checkSignIn, startSignIn } from './plan-sign-in.ts';

type Tenant = Parameters<typeof evaluationRoutes>[1];
type Options = {
  cipher?: SecretCipher | undefined;
  /** The signed-in person; an organization API key is none. */
  actor?: ((request: FastifyRequest) => OAuthActor | undefined) | undefined;
};
const root = '/v1/orgs/:orgId/plan-sign-ins';

export const planSignInRoutes = (api: ZodApp, tenant: Tenant, { cipher, actor }: Options) => {
  /** Refuses before any call to the provider: the role is checked inside the tenant transaction. */
  const signIn = async (request: FastifyRequest) => {
    const userId = await tenant(request, () => Promise.resolve(actor?.(request)?.id));
    if (userId === undefined) {
      throw new ApiError({
        status: 403,
        code: 'ORG_ADMIN_REQUIRED',
        message: 'An organization admin must sign in to a plan, not an API key.',
      });
    }
    if (!cipher) {
      throw new ApiError({
        status: 503,
        code: 'SECRET_UNAVAILABLE',
        message:
          'Customer secrets are not configured. Ask the operator to mount the protected encryption key file.',
      });
    }
    return {
      write: <T>(work: Parameters<typeof tenant<T>>[1]) => tenant(request, work),
      cipher,
      userId,
    };
  };
  api.post(
    root,
    {
      config: { access: 'organization_admin' },
      schema: {
        summary: 'Start a plan sign-in.',
        body: planSignInStartSchema,
        response: { 201: planSignInSchema },
      },
    },
    async (request, reply) => {
      const person = await signIn(request);
      const { plan } = request.body;
      if (plan === 'claude-plan') {
        throw new ApiError({
          status: 501,
          code: 'PLAN_SIGN_IN_UNAVAILABLE',
          message: "Claude sign-in isn't available yet.",
          hint: 'Use an Anthropic API key, or run malm ai-providers add claude-plan.',
        });
      }
      return reply.code(201).send(await startSignIn(person, plan));
    },
  );
  api.post(
    `${root}/:signInId/check`,
    {
      config: { access: 'organization_admin' },
      schema: {
        summary: 'Check a plan sign-in, and save it once the provider has approved it.',
        response: { 200: planSignInStatusSchema },
      },
    },
    async (request) =>
      checkSignIn(await signIn(request), planSignInParamsSchema.parse(request.params).signInId),
  );
};
