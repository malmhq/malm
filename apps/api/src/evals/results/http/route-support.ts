import type { FastifyReply } from 'fastify';
import type { createObjectStore } from '@malm/object-storage';
import { ApiError } from '@malm/contracts';
import type { ZodApp } from '../../../openapi/openapi.ts';
import type { evaluationRoutes } from '../../definitions/routes.ts';
import { readControllerExecutionResultRow } from '../controller-execution.ts';
import { executionOnlyParamsSchema, readExecutionEvaluationId } from '../../executions/records.ts';
import { orgParamsSchema } from '../../../request-handling/request.schema.ts';

export type ResultRoutes = {
  api: ZodApp;
  withTenant: Parameters<typeof evaluationRoutes>[1];
  store: ReturnType<typeof createObjectStore>;
  bucket: string;
};
export type ResultRequest = Parameters<ResultRoutes['withTenant']>[0];

export const notFound = (message: string) =>
  new ApiError({ status: 404, code: 'NOT_FOUND', message });

export const base = '/v1/orgs/:orgId/executions/:executionId';

export const executionParams = async (routes: ResultRoutes, request: ResultRequest) => {
  const orgId = orgParamsSchema.parse(request.params).orgId;
  const executionId = executionOnlyParamsSchema.parse(request.params).executionId;
  const evaluationId = await routes.withTenant(request, (client, org) =>
    readExecutionEvaluationId(client, org.id, executionId),
  );
  return { orgId, evaluationId, executionId };
};

/** The finalized parent result row, pinned to `baseline` when one is given. */
export const readParentRow = (
  routes: ResultRoutes,
  request: ResultRequest,
  pinned: { evaluationId: string; executionId: string; baseline: string | undefined },
) =>
  routes.withTenant(request, (client, org) =>
    readControllerExecutionResultRow(
      client,
      { org: org.id, evaluation: pinned.evaluationId, execution: pinned.executionId },
      pinned.baseline,
    ),
  );

// Headers go on before any await so an error reply is not cacheable either.
export const privateJson = (reply: FastifyReply) =>
  reply.header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff');
