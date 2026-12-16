import type { FastifyInstance } from 'fastify';
import type { Database } from '../database/connection.ts';
import { checkRuntimeRole } from '../database/client.ts';

/** Health routes, served only on the private listener. */
export const internalRoutes = (privateApi: FastifyInstance, pool: Database) => {
  privateApi.get('/health/live', { config: { access: 'internal' } }, () => ({ status: 'alive' }));
  privateApi.get('/health/ready', { config: { access: 'internal' } }, async () => {
    await checkRuntimeRole(pool);
    return { status: 'ready' };
  });
};
