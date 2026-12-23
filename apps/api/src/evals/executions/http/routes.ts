import {
  executionListQuerySchema,
  executionListSchema,
  executionSchema,
  executionSelectionSchema,
  executionSubmissionSchema,
  executionTrendQuerySchema,
  executionTrendSchema,
  usageSchema,
} from '@malm/eval-contracts';
import { evaluationParamsSchema } from '../../definitions/definitions.schema.ts';
import { listExecutions } from '../history/list.ts';
import { readTrend } from '../history/trend.ts';
import { readUsage } from '../history/usage.ts';
import { executionOnlyParamsSchema, readExecutionEvaluationId } from '../records.ts';
import { cancelExecution, previewExecution, readExecution } from '../service.ts';
import { submitExecution } from '../submission.ts';
import type { SandboxProvider } from '@malm/contracts';
import type { FastifyRequest } from 'fastify';
import type { ZodApp } from '../../../openapi/openapi.ts';
import type { createObjectStore } from '@malm/object-storage';
import type { evaluationRoutes } from '../../definitions/routes.ts';
import { orgParamsSchema } from '../../../request-handling/request.schema.ts';

type WithTenant = Parameters<typeof evaluationRoutes>[1];

export type ExecutionRoutesContext = {
  withTenant: WithTenant;
  store: ReturnType<typeof createObjectStore>;
  bucket: string;
  traceparent?: (request: FastifyRequest) => string | undefined;
  refusedSandboxProviders: readonly SandboxProvider[];
};

const root = '/v1/orgs/:orgId';

const collectionRoutes = (
  api: ZodApp,
  { withTenant, store, bucket, traceparent, refusedSandboxProviders }: ExecutionRoutesContext,
) => {
  api.post(
    `${root}/evaluations/:evaluationId/executions/preview`,
    {
      config: { access: 'organization' },
      schema: { summary: 'Preview an execution.', body: executionSelectionSchema },
    },
    async (request) => {
      const { evaluationId } = evaluationParamsSchema.parse(request.params);
      return withTenant(request, (client, org) =>
        previewExecution(client, org, {
          body: request.body,
          evaluationId,
          refusedSandboxProviders,
        }),
      );
    },
  );
  api.post(
    `${root}/executions`,
    {
      config: { access: 'organization' },
      schema: {
        summary: 'Submit an execution.',
        body: executionSubmissionSchema,
        response: { 202: executionSchema },
      },
    },
    async (request, reply) => {
      const { body } = request;
      const execution = await submitExecution({
        tenant: (work) => withTenant(request, work),
        store,
        bucket,
        orgId: orgParamsSchema.parse(request.params).orgId,
        evaluationId: body.evaluation_id,
        body,
        acceptedTrace: traceparent?.(request),
        refusedSandboxProviders,
      });
      reply.code(202);
      return execution;
    },
  );
  api.get(
    `${root}/executions`,
    {
      config: { access: 'organization' },
      schema: {
        summary: 'List executions.',
        querystring: executionListQuerySchema,
        response: { 200: executionListSchema },
      },
    },
    async (request) =>
      withTenant(request, (client, org) => listExecutions(client, org.id, request.query)),
  );
  api.get(
    `${root}/usage`,
    {
      config: { access: 'organization' },
      schema: {
        summary: "Read the organization's usage this month.",
        response: { 200: usageSchema },
      },
    },
    async (request) => withTenant(request, (client, org) => readUsage(client, org.id)),
  );
};

const trendRoute = (api: ZodApp, withTenant: WithTenant) => {
  api.get(
    `${root}/evaluations/:evaluationId/trend`,
    {
      config: { access: 'organization' },
      schema: {
        summary: "Read the trend of an evaluation's latest runs.",
        querystring: executionTrendQuerySchema,
        response: { 200: executionTrendSchema },
      },
    },
    async (request) => {
      const { evaluationId } = evaluationParamsSchema.parse(request.params);
      const { limit = 10, execution_id, base_branch } = request.query;
      const compared =
        execution_id && base_branch ? { execution: execution_id, branch: base_branch } : undefined;
      return withTenant(request, (client, org) =>
        readTrend(client, { org: org.id, evaluation: evaluationId, limit, compared }),
      );
    },
  );
};

const readRoutes = (api: ZodApp, withTenant: WithTenant) => {
  const executionParams = async (
    request: Parameters<typeof withTenant>[0],
  ): Promise<{ orgId: string; evaluationId: string; executionId: string }> => {
    const executionId = executionOnlyParamsSchema.parse(request.params).executionId;
    const evaluationId = await withTenant(request, (client, org) =>
      readExecutionEvaluationId(client, org.id, executionId),
    );
    return {
      orgId: orgParamsSchema.parse(request.params).orgId,
      evaluationId,
      executionId,
    };
  };
  api.get(
    `${root}/executions/:executionId`,
    {
      config: { access: 'organization' },
      schema: { summary: 'Read an execution.', response: { 200: executionSchema } },
    },
    async (request) => {
      const params = await executionParams(request);
      return withTenant(request, (client, org) => readExecution(client, org, { params }));
    },
  );
  api.post(
    `${root}/executions/:executionId/cancel`,
    {
      config: { access: 'organization' },
      schema: { summary: 'Cancel an execution.', response: { 200: executionSchema } },
    },
    async (request) => {
      const params = await executionParams(request);
      return withTenant(request, (client, org, actor) =>
        cancelExecution(client, org, { actor, params }),
      );
    },
  );
};

export const executionRoutes = (api: ZodApp, context: ExecutionRoutesContext) => {
  collectionRoutes(api, context);
  trendRoute(api, context.withTenant);
  readRoutes(api, context.withTenant);
};
