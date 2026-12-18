import type { FastifyInstance } from 'fastify';
import {
  executionResultsParamsSchema,
  executionVisibilityRequestSchema,
} from '@malm/eval-contracts';
import type { createObjectStore } from '@malm/object-storage';
import type { evaluationRoutes } from '../definitions/routes.ts';
import { readExecutionEvaluationId } from '../executions/records.ts';
import {
  readControllerExecutionCheckpoint,
  readControllerExecutionResultRow,
} from '../results/controller-execution.ts';
import { requestTransferSignal } from '../transfer.ts';
import { redactionUnchecked, resultsNotFound, switchVisibility } from './service.ts';

type Routes = {
  withTenant: Parameters<typeof evaluationRoutes>[1];
  store: ReturnType<typeof createObjectStore>;
  bucket: string;
};

export const publicationRoutes = (api: FastifyInstance, routes: Routes) => {
  const { withTenant, store, bucket } = routes;
  api.put(
    '/v1/orgs/:orgId/executions/:executionId/visibility',
    { config: { access: 'organization_admin' } },
    async (request, reply) => {
      const { executionId } = executionResultsParamsSchema.parse(request.params);
      const { visibility } = executionVisibilityRequestSchema.parse(request.body);
      const requestedAt = new Date();
      if (visibility === 'public') {
        // The manifest lives in object storage, so read it before the write transaction.
        const row = await withTenant(request, async (client, org) =>
          readControllerExecutionResultRow(client, {
            org: org.id,
            evaluation: await readExecutionEvaluationId(client, org.id, executionId),
            execution: executionId,
          }),
        );
        const transfer = requestTransferSignal(request, reply);
        const manifest = await (async () => {
          try {
            return (
              row &&
              (await readControllerExecutionCheckpoint({ store, bucket }, row, transfer.signal))
            );
          } finally {
            transfer.close();
          }
        })();
        if (!manifest?.redaction_checked) {
          throw redactionUnchecked();
        }
        if (!manifest.files.some((file) => file.path === 'results.json')) {
          throw resultsNotFound();
        }
      }
      return withTenant(request, async (client, org) => {
        await readExecutionEvaluationId(client, org.id, executionId);
        return switchVisibility(
          client,
          { org: org.id, execution: executionId, requestedAt },
          visibility,
        );
      });
    },
  );
};
