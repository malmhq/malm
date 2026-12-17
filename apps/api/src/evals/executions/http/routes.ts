import {
  executionListQuerySchema,
  executionSelectionSchema,
  executionSubmissionSchema,
} from '@malm/eval-contracts';
import { evaluationParamsSchema } from '../../definitions/definitions.schema.ts';
import { listExecutions } from '../history/list.ts';
import { executionOnlyParamsSchema, readExecutionEvaluationId } from '../records.ts';
import { cancelExecution, previewExecution, readExecution } from '../service.ts';
import { submitExecution } from '../submission.ts';
import type { SandboxProvider } from '@malm/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { createObjectStore } from '@malm/object-storage';
import type { SecretCipher } from '../../../secrets/encryption.ts';
import type { evaluationRoutes } from '../../definitions/routes.ts';
import { orgParamsSchema } from '../../../request-handling/request.schema.ts';

type WithTenant = Parameters<typeof evaluationRoutes>[1];

export type ExecutionRoutesContext = {
  withTenant: WithTenant;
  store: ReturnType<typeof createObjectStore>;
  bucket: string;
  traceparent?: (request: FastifyRequest) => string | undefined;
  secrets?: SecretCipher;
  refusedSandboxProviders: readonly SandboxProvider[];
};

const root = '/v1/orgs/:orgId';

const collectionRoutes = (
  api: FastifyInstance,
  {
    withTenant,
    store,
    bucket,
    traceparent,
    secrets,
    refusedSandboxProviders,
  }: ExecutionRoutesContext,
) => {
  api.post(
    `${root}/evaluations/:evaluationId/executions/preview`,
    { config: { access: 'organization' } },
    async (request) => {
      const body = executionSelectionSchema.parse(request.body);
      const { evaluationId } = evaluationParamsSchema.parse(request.params);
      return withTenant(request, (client, org) =>
        previewExecution(client, org, {
          body,
          evaluationId,
          refusedSandboxProviders,
          ...(secrets ? { secrets } : {}),
        }),
      );
    },
  );
  api.post(`${root}/executions`, { config: { access: 'organization' } }, async (request, reply) => {
    const body = executionSubmissionSchema.parse(request.body);
    const execution = await submitExecution({
      tenant: (work) => withTenant(request, work),
      store,
      bucket,
      orgId: orgParamsSchema.parse(request.params).orgId,
      evaluationId: body.evaluation_id,
      body,
      acceptedTrace: traceparent?.(request),
      refusedSandboxProviders,
      ...(secrets ? { secrets } : {}),
    });
    reply.code(202);
    return execution;
  });
  api.get(`${root}/executions`, { config: { access: 'organization' } }, async (request) => {
    const query = executionListQuerySchema.parse(request.query);
    return withTenant(request, (client, org) => listExecutions(client, org.id, query));
  });
};

const readRoutes = (api: FastifyInstance, withTenant: WithTenant) => {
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
    { config: { access: 'organization' } },
    async (request) => {
      const params = await executionParams(request);
      return withTenant(request, (client, org) => readExecution(client, org, { params }));
    },
  );
  api.post(
    `${root}/executions/:executionId/cancel`,
    { config: { access: 'organization' } },
    async (request) => {
      const params = await executionParams(request);
      return withTenant(request, (client, org, actor) =>
        cancelExecution(client, org, { actor, params }),
      );
    },
  );
};

export const executionRoutes = (api: FastifyInstance, context: ExecutionRoutesContext) => {
  collectionRoutes(api, context);
  readRoutes(api, context.withTenant);
};
