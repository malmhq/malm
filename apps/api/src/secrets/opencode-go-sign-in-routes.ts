import type { FastifyRequest } from 'fastify';
import {
  ApiError,
  opencodeGoSignInParamsSchema,
  opencodeGoSignInSchema,
  opencodeGoSignInStatusSchema,
} from '@malm/contracts';
import type { ZodApp } from '../openapi/openapi.ts';
import type { evaluationRoutes } from '../evals/definitions/routes.ts';
import type { SecretCipher } from './encryption.ts';
import type { OAuthActor } from './oauth-consent.ts';
import { checkSignIn, startSignIn } from './opencode-go-sign-in.ts';

type Tenant = Parameters<typeof evaluationRoutes>[1];
type Options = {
  cipher?: SecretCipher | undefined;
  /** The signed-in person; an organization API key is none. */
  actor?: ((request: FastifyRequest) => OAuthActor | undefined) | undefined;
};
const root = '/v1/orgs/:orgId/opencode-go-sign-ins';

export const opencodeGoSignInRoutes = (api: ZodApp, tenant: Tenant, { cipher, actor }: Options) => {
  /** Refuses before any call to OpenCode: the role is checked inside the tenant transaction. */
  const signIn = async (request: FastifyRequest) => {
    const userId = await tenant(request, () => Promise.resolve(actor?.(request)?.id));
    if (userId === undefined) {
      throw new ApiError({
        status: 403,
        code: 'ORG_ADMIN_REQUIRED',
        message: 'An organization admin must sign in to OpenCode, not an API key.',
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
        summary: 'Start an OpenCode Go sign-in.',
        response: { 201: opencodeGoSignInSchema },
      },
    },
    async (request, reply) => reply.code(201).send(await startSignIn(await signIn(request))),
  );
  api.post(
    `${root}/:signInId/check`,
    {
      config: { access: 'organization_admin' },
      schema: {
        summary: 'Check an OpenCode Go sign-in, and save it once OpenCode has approved it.',
        response: { 200: opencodeGoSignInStatusSchema },
      },
    },
    async (request) =>
      checkSignIn(
        await signIn(request),
        opencodeGoSignInParamsSchema.parse(request.params).signInId,
      ),
  );
};
