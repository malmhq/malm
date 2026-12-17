import type { FastifyInstance } from 'fastify';
import { type SandboxProvider, sandboxSelectSchema } from '@malm/contracts';
import type { evaluationRoutes } from '../evals/definitions/routes.ts';
import type { SecretCipher } from '../secrets/encryption.ts';
import { sandboxSettings, selectSandbox } from './service.ts';

type Tenant = Parameters<typeof evaluationRoutes>[1];
const root = '/v1/orgs/:orgId/sandbox';

/** The organization's sandbox choice: read it, or choose a provider and its secret. */
export const sandboxRoutes = (
  api: FastifyInstance,
  tenant: Tenant,
  { cipher, refused }: { cipher: SecretCipher | undefined; refused: readonly SandboxProvider[] },
) => {
  api.get(root, { config: { access: 'organization' } }, (request) =>
    tenant(request, (db, org) => sandboxSettings(db, org.id, cipher)),
  );
  api.put(root, { config: { access: 'organization_admin' } }, (request) => {
    const input = sandboxSelectSchema.parse(request.body);
    return tenant(request, (db, org) =>
      selectSandbox(db, { orgId: org.id, input, cipher, refused }),
    );
  });
};
