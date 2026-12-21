import type { FastifyRequest } from 'fastify';
import { organizationSchema } from '@malm/contracts';
import type { ZodApp } from '../../openapi/openapi.ts';
import type { Transaction } from '../../database/connection.ts';
import type { Actor, Organization } from '@malm/contracts';
import {
  evaluationListQuerySchema,
  evaluationListSchema,
  evaluationSchema,
  evaluationUpdateSchema,
  evaluationWriteSchema,
} from '@malm/eval-contracts';
import { evaluationParamsSchema, encodedCursorSchema } from './definitions.schema.ts';
import { createEval, listEvals, readEval, updateEval } from './service.ts';

export const evaluationRoutes = (
  api: ZodApp,
  withTenant: <T>(
    request: FastifyRequest,
    work: (client: Transaction, org: Organization, actor: Actor) => Promise<T>,
  ) => Promise<T>,
) => {
  api.get(
    '/v1/orgs/:orgId',
    {
      config: { access: 'organization' },
      schema: { summary: 'Read the organization.', response: { 200: organizationSchema } },
    },
    (request) => withTenant(request, (_client, org) => Promise.resolve(org)),
  );
  api.post(
    '/v1/orgs/:orgId/evaluations',
    {
      config: { access: 'organization' },
      schema: {
        summary: 'Create an evaluation.',
        body: evaluationWriteSchema,
        response: { 201: evaluationSchema },
      },
    },
    async (request, reply) => {
      const result = await withTenant(request, (client, org, actor) =>
        createEval(client, { org, actor }, request.body),
      );
      reply.code(201);
      return result;
    },
  );
  api.get(
    '/v1/orgs/:orgId/evaluations',
    {
      config: { access: 'organization' },
      schema: {
        summary: 'List evaluations.',
        querystring: evaluationListQuerySchema,
        response: { 200: evaluationListSchema },
      },
    },
    (request) => {
      const { limit, cursor, q } = request.query;
      const after = cursor ? encodedCursorSchema.parse(cursor) : null;
      return withTenant(request, (client, org) =>
        listEvals(client, org.id, { limit, after, q: q || undefined }),
      );
    },
  );
  api.get(
    '/v1/orgs/:orgId/evaluations/:evaluationId',
    {
      config: { access: 'organization' },
      schema: { summary: 'Read an evaluation.', response: { 200: evaluationSchema } },
    },
    (request) => {
      const { evaluationId } = evaluationParamsSchema.parse(request.params);
      return withTenant(request, (client, org) => readEval(client, org.id, evaluationId));
    },
  );
  api.put(
    '/v1/orgs/:orgId/evaluations/:evaluationId',
    {
      config: { access: 'organization' },
      schema: {
        summary: 'Update an evaluation.',
        body: evaluationUpdateSchema,
        response: { 200: evaluationSchema },
      },
    },
    (request) => {
      const { evaluationId } = evaluationParamsSchema.parse(request.params);
      return withTenant(request, (client, org) =>
        updateEval(client, { orgId: org.id, id: evaluationId }, request.body),
      );
    },
  );
};
