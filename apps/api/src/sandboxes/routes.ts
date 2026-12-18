import { type SandboxProvider, sandboxSelectSchema, sandboxSettingsSchema } from '@malm/contracts';
import type { ZodApp } from '../openapi/openapi.ts';
import type { evaluationRoutes } from '../evals/definitions/routes.ts';
import type { SecretCipher } from '../secrets/encryption.ts';
import { sandboxSettings, selectSandbox } from './service.ts';

type Tenant = Parameters<typeof evaluationRoutes>[1];
const root = '/v1/orgs/:orgId/sandbox';

/** The organization's sandbox choice: read it, or choose a provider and its secret. */
export const sandboxRoutes = (
  api: ZodApp,
  tenant: Tenant,
  { cipher, refused }: { cipher: SecretCipher | undefined; refused: readonly SandboxProvider[] },
) => {
  api.get(
    root,
    {
      config: { access: 'organization' },
      schema: {
        summary: 'Read the sandbox settings.',
        response: { 200: sandboxSettingsSchema },
      },
    },
    (request) => tenant(request, (db, org) => sandboxSettings(db, org.id, cipher)),
  );
  api.put(
    root,
    {
      config: { access: 'organization_admin' },
      schema: {
        summary: 'Select the sandbox provider.',
        body: sandboxSelectSchema,
        response: { 200: sandboxSettingsSchema },
      },
    },
    (request) =>
      tenant(request, (db, org) =>
        selectSandbox(db, { orgId: org.id, input: request.body, cipher, refused }),
      ),
  );
};
