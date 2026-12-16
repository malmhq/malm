import type { FastifyInstance } from 'fastify';
import type { Database } from '../database/connection.ts';
import { checkRuntimeRole } from '../database/client.ts';
import type { createTelemetry } from '../observability/telemetry.ts';

/** Health and metrics routes, served only on the private listener. */
export const internalRoutes = (
  privateApi: FastifyInstance,
  pool: Database,
  telemetry: ReturnType<typeof createTelemetry>,
) => {
  privateApi.get('/health/live', { config: { access: 'internal' } }, () => ({ status: 'alive' }));
  privateApi.get('/health/ready', { config: { access: 'internal' } }, async () => {
    await checkRuntimeRole(pool);
    return { status: 'ready' };
  });
  privateApi.get('/metrics', { config: { access: 'internal' } }, (_request, reply) =>
    reply.type('text/plain').send(telemetry.metrics()),
  );
};
