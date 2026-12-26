import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ZodApp } from '../../../openapi/openapi.ts';
import {
  savedRequestHash,
  executionGradeRequestSchema,
  executionRenderRequestSchema,
  executionSchema,
} from '@malm/eval-contracts';
import type { evaluationRoutes } from '../../definitions/routes.ts';
import type { createObjectStore } from '@malm/object-storage';
import { executionOnlyParamsSchema, readExecutionEvaluationId } from '../records.ts';
import { orgParamsSchema } from '../../../request-handling/request.schema.ts';
import { ApiError, type SandboxProvider } from '@malm/contracts';
import { requireOfferedSandbox } from '../../../sandboxes/service.ts';
import type { z } from 'zod';
import { requestTransferSignal } from '../../transfer.ts';
import { readSavedReplay } from './admission.ts';
import {
  readControllerExecutionResultRow,
  readControllerExecutionCheckpoint,
} from '../../results/controller-execution.ts';
import { admitControllerRerun } from '../controller/actions/rerun.ts';
import { admitControllerSavedAction } from '../controller/actions/admission.ts';
import { readControllerReviewSource, checkControllerReviewSource } from '../judging/controller.ts';

type SavedActionRoutes = {
  withTenant: Parameters<typeof evaluationRoutes>[1];
  store: ReturnType<typeof createObjectStore>;
  bucket: string;
  traceparent?: (request: FastifyRequest) => string | undefined;
  refusedSandboxProviders: readonly SandboxProvider[];
};

/** One admitted request: its action, parsed body and replay hash. */
type SavedActionAdmission = {
  action: Parameters<typeof savedRequestHash>[0];
  request: FastifyRequest;
  reply: FastifyReply;
  params: { orgId: string; evaluationId: string; executionId: string };
  body: z.infer<typeof executionGradeRequestSchema | typeof executionRenderRequestSchema>;
  hash: string;
};

const readReviewSources = (
  { withTenant }: SavedActionRoutes,
  { request, params, body }: SavedActionAdmission,
) =>
  withTenant(request, async (client, org) => {
    const sources = [];
    for (const trial of body.trials) {
      sources.push(
        await readControllerReviewSource(
          client,
          { org_id: org.id, evaluation_id: params.evaluationId, execution_id: params.executionId },
          trial,
        ),
      );
    }
    return sources;
  });

/** Storage checks run under the request's transfer signal, outside tenant transactions. */
const checkSavedActionSources = async (
  routes: SavedActionRoutes,
  admission: SavedActionAdmission,
  row: NonNullable<Awaited<ReturnType<typeof readControllerExecutionResultRow>>>,
) => {
  const { store, bucket } = routes;
  const transfer = requestTransferSignal(admission.request, admission.reply);
  try {
    await readControllerExecutionCheckpoint({ store, bucket }, row, transfer.signal);
    if (admission.action === 'judge') {
      const sources = await readReviewSources(routes, admission);
      for (const source of sources) {
        await checkControllerReviewSource(source, { store, bucket }, transfer.signal);
      }
    }
  } finally {
    transfer.close();
  }
};

const admitSavedAction = (
  { withTenant, traceparent, refusedSandboxProviders }: SavedActionRoutes,
  { action, request, params, body, hash }: SavedActionAdmission,
) =>
  withTenant(request, async (client, org, actor) => {
    // A rerun starts trials and a review starts its reviewer; grade and render run offline.
    if (action !== 'grade' && action !== 'render') {
      await requireOfferedSandbox(client, { orgId: org.id, refused: refusedSandboxProviders });
    }
    const input = {
      org: org.id,
      evaluation: params.evaluationId,
      execution: params.executionId,
      body,
      hash,
      actor,
      traceparent: traceparent?.(request),
    };
    return action === 'rerun'
      ? admitControllerRerun(client, input)
      : admitControllerSavedAction(action, client, input);
  });

export const savedActionRoutes = (
  api: ZodApp,
  withTenant: SavedActionRoutes['withTenant'],
  options: Omit<SavedActionRoutes, 'withTenant'>,
) => {
  const routes = { withTenant, ...options };
  for (const [action, segment, summary] of [
    ['grade', 'grade', 'Grade a saved execution again.'],
    ['rerun', 'rerun', 'Rerun trials of a saved execution.'],
    ['render', 'render', 'Render the report of a saved execution.'],
    ['judge', 'review', 'Review a saved execution.'],
  ] as const) {
    api.post(
      `/v1/orgs/:orgId/executions/:executionId/${segment}`,
      {
        config: { access: 'organization' },
        schema: {
          summary,
          description: 'Returns 200 when the same request is replayed.',
          body: action === 'render' ? executionRenderRequestSchema : executionGradeRequestSchema,
          response: { 202: executionSchema },
        },
      },
      async (request, reply) => {
        const orgId = orgParamsSchema.parse(request.params).orgId;
        const executionId = executionOnlyParamsSchema.parse(request.params).executionId;
        const evaluationId = await withTenant(request, (client, org) =>
          readExecutionEvaluationId(client, org.id, executionId),
        );
        const params = { orgId, evaluationId, executionId };
        const { body } = request;
        const hash = savedRequestHash(action, params, body);
        let execution = await withTenant(request, (client, org) =>
          readSavedReplay(action, client, {
            org: org.id,
            evaluation: params.evaluationId,
            execution: params.executionId,
            request: body.request_id,
            hash,
          }),
        );
        if (!execution) {
          const row = await withTenant(request, (client, org) =>
            readControllerExecutionResultRow(
              client,
              { org: org.id, evaluation: params.evaluationId, execution: params.executionId },
              body.baseline_sha256,
            ),
          );
          if (!row || row.head.action_revision !== body.expected_revision) {
            throw new ApiError({
              status: 409,
              code:
                action === 'rerun' ? 'EXECUTION_RERUN_BASELINE_STALE' : 'EXECUTION_BASELINE_STALE',
              message: 'Use the current acknowledged parent checkpoint.',
            });
          }
          // Its sealed records hold the old agent shape, which no saved action can read.
          if (row.predates_agent_shape) {
            throw new ApiError({
              status: 409,
              code: 'EXECUTION_PREDATES_AGENT_SHAPE',
              message:
                'This run was made before eval.json named a harness, model and host, so it can no longer be graded, reviewed, rendered or rerun. Its results and report still open.',
              hint: 'Run the evaluation again with malm eval execute.',
            });
          }
          const admission = { action, request, reply, params, body, hash };
          await checkSavedActionSources(routes, admission, row);
          execution = await admitSavedAction(routes, admission);
          reply.code(202);
        }
        return execution;
      },
    );
  }
};
