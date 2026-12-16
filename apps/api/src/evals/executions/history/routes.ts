import {
  trialAttemptHistoryQuerySchema,
  trialGradeHistorySchema,
  executionTrialQuerySchema,
} from '@malm/eval-contracts';
import { executionOnlyParamsSchema, readExecutionEvaluationId } from '../records.ts';
import { listExecutionTrials, readExecutionTrial } from './trials.ts';
import { listTrialAttempts, readTrialAttempt } from './attempts.ts';
import {
  trialGradeParamsSchema,
  trialGradeResourceParamsSchema,
  trialHistoryParamsSchema,
} from './attempts.schema.ts';
import { readTrialGrade, readTrialGrades } from './grades.ts';
import type { FastifyInstance } from 'fastify';
import type { evaluationRoutes } from '../../definitions/routes.ts';

type WithTenant = Parameters<typeof evaluationRoutes>[1];
type History = {
  api: FastifyInstance;
  withTenant: WithTenant;
  base: string;
  evaluationFor: (request: Parameters<WithTenant>[0]) => Promise<string>;
};

const trialRoutes = ({ api, withTenant, base, evaluationFor }: History) => {
  api.get(`${base}/trials/:trialId`, { config: { access: 'organization' } }, async (request) => {
    const params = trialHistoryParamsSchema.parse(request.params);
    const evaluationId = await evaluationFor(request);
    return withTenant(request, (client, org) =>
      readExecutionTrial(
        client,
        { org_id: org.id, evaluation_id: evaluationId, execution_id: params.executionId },
        params.trialId,
      ),
    );
  });
  api.get(`${base}/trials`, { config: { access: 'organization' } }, async (request) => {
    const params = trialHistoryParamsSchema.omit({ trialId: true }).parse(request.params);
    const query = executionTrialQuerySchema.parse(request.query);
    const evaluationId = await evaluationFor(request);
    return withTenant(request, (client, org) =>
      listExecutionTrials(
        client,
        { org_id: org.id, evaluation_id: evaluationId, execution_id: params.executionId },
        query,
      ),
    );
  });
};

const attemptRoutes = ({ api, withTenant, base, evaluationFor }: History) => {
  api.get(
    `${base}/trials/:trialId/attempts`,
    { config: { access: 'organization' } },
    async (request) => {
      const params = trialHistoryParamsSchema.parse(request.params);
      const { limit, cursor } = trialAttemptHistoryQuerySchema.parse(request.query);
      const evaluationId = await evaluationFor(request);
      return withTenant(request, (client, org) =>
        listTrialAttempts(client, org, {
          params: { ...params, evaluationId },
          limit,
          cursor,
        }),
      );
    },
  );
  api.get(
    `${base}/trials/:trialId/attempts/:attempt`,
    { config: { access: 'organization' } },
    async (request) => {
      const params = trialGradeParamsSchema.parse(request.params);
      const evaluationId = await evaluationFor(request);
      return withTenant(request, (client, org) =>
        readTrialAttempt(client, {
          org: org.id,
          evaluation: evaluationId,
          execution: params.executionId,
          trial: params.trialId,
          attempt: params.attempt,
        }),
      );
    },
  );
};

const gradeRoutes = ({ api, withTenant, base, evaluationFor }: History) => {
  api.get(
    `${base}/trials/:trialId/attempts/:attempt/grades`,
    { config: { access: 'organization' } },
    async (request) => {
      const params = trialGradeParamsSchema.parse(request.params);
      const { cursor, limit } = trialAttemptHistoryQuerySchema.parse(request.query);
      const evaluationId = await evaluationFor(request);
      return withTenant(request, async (client, org) =>
        trialGradeHistorySchema.parse({
          org_id: org.id,
          evaluation_id: evaluationId,
          execution_id: params.executionId,
          trial_id: params.trialId,
          attempt: params.attempt,
          ...(await readTrialGrades(
            client,
            {
              org: org.id,
              evaluation: evaluationId,
              execution: params.executionId,
              trial: params.trialId,
              attempt: params.attempt,
            },
            { cursor, limit },
          )),
        }),
      );
    },
  );
  api.get(
    `${base}/trials/:trialId/attempts/:attempt/grades/:gradeId`,
    { config: { access: 'organization' } },
    async (request) => {
      const params = trialGradeResourceParamsSchema.parse(request.params);
      const evaluationId = await evaluationFor(request);
      return withTenant(request, (client, org) =>
        readTrialGrade(client, {
          org: org.id,
          evaluation: evaluationId,
          execution: params.executionId,
          trial: params.trialId,
          attempt: params.attempt,
          gradeId: params.gradeId,
        }),
      );
    },
  );
};

export const attemptHistoryRoutes = (api: FastifyInstance, withTenant: WithTenant) => {
  const evaluationFor = (request: Parameters<WithTenant>[0]) =>
    withTenant(request, (client, org) =>
      readExecutionEvaluationId(
        client,
        org.id,
        executionOnlyParamsSchema.parse(request.params).executionId,
      ),
    );
  const history = {
    api,
    withTenant,
    base: '/v1/orgs/:orgId/executions/:executionId',
    evaluationFor,
  };
  trialRoutes(history);
  gradeRoutes(history);
  attemptRoutes(history);
};
