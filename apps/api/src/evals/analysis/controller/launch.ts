import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { analysisExecutionSchema } from '@malm/eval-contracts';
import { withAnalysisController } from '../controller.ts';
import { executions } from '../../database/tables/executions.ts';
import { analysisOutputSchema, analysisLaunchSchema } from './controller.schema.ts';
import type { PreparedAnalysis } from './prepare.ts';
import { analysisPlanRefused, analystChildInput } from './route.ts';
import type { AnalysisJob } from './job.ts';
import { runtimeRecord } from './runtime.ts';
import { optionalControllerFact, saveControllerFact } from '../../executions/controller/state.ts';
import { runBoundedChild } from '../../executions/controller/runtime/child.ts';
import {
  ControllerOperationError,
  reportControllerError,
} from '../../executions/controller/diagnostics.ts';
import { controllerHostProof } from '../../executions/controller/runtime/host-proof.ts';
import { controllerModelCredential } from '../../executions/controller/model.ts';
import { prepareProviderReview } from '../../executions/controller/reviewers/provider.ts';

/** A Claude analyst of a plan execution runs on the server's plan token, as its reviewers do. */
const analysisUsesPlan = async (job: AnalysisJob) =>
  job.row.reviewer_agent.kind === 'claude' &&
  (await withAnalysisController(job.pool, job.scope, async (client) => {
    const [execution] = await client
      .select({ plan: executions.uses_plan_auth })
      .from(executions)
      .where(
        and(eq(executions.org_id, job.scope.org_id), eq(executions.id, job.scope.execution_id)),
      );
    return execution?.plan === true;
  }));

const analysisModel = async (
  job: AnalysisJob,
  { observed, anchor }: PreparedAnalysis,
  planAuth: boolean,
) =>
  controllerModelCredential({
    config: job.runtime,
    pool: job.pool,
    owner: {
      org_id: job.row.org_id,
      execution_id: job.row.execution_id,
      request_id: job.row.id,
      controller_id: job.row.controller_id,
      trial_id: anchor.trial_id,
      attempt: anchor.attempt,
      purpose: 'analysis',
    },
    agent: job.row.reviewer_agent,
    directory: job.root,
    existingOnly: observed.reviewer?.launch_requested === true,
    planAuth,
  });

type AnalysisModel = Awaited<ReturnType<typeof analysisModel>>;

/** A controller-local analyst starts as this container's own child, with no sandbox to place. */
const launchLocalAnalyst = async (job: AnalysisJob, prepared: PreparedAnalysis) => {
  job.shutdown.throwIfAborted();
  job.workSignal.throwIfAborted();
  await saveControllerFact(join(job.root, 'launch.json'), {
    input_sha256: prepared.inputSha256,
    source_sha256: job.identity.sha256,
    settings_sha256: job.row.settings_sha256,
  });
};

/** A provider organization runs the analyst in its own sandbox; local Docker runs a container. */
const analystProvider = (job: AnalysisJob) =>
  job.sandboxProvider
    ? prepareProviderReview({
        config: job.runtime,
        pool: job.pool,
        scope: job.scope,
        agent: job.row.reviewer_agent,
        provider: job.sandboxProvider,
        directory: job.root,
        sessionId: job.row.id,
        signal: job.workSignal,
      })
    : Promise.resolve(undefined);

/**
 * Run the analyst as this controller's own child and record its output.
 */
const executeAnalyst = async (
  job: AnalysisJob,
  prepared: PreparedAnalysis,
  model: AnalysisModel,
) => {
  await launchLocalAnalyst(job, prepared);
  const provider = await analystProvider(job);
  try {
    const invocation = analysisExecutionSchema.parse({
      ...prepared.frozen.invocation,
      protocol: 'analysis_execute_v1',
      input_sha256: prepared.inputSha256,
      placement: null,
      ...(provider ? { provider: provider.sandbox } : {}),
      python: job.config.CONTROLLER_PYTHON,
      model_base_url: model.base_url,
      model_nonce: model.nonce,
    });
    const result = await runBoundedChild(
      job.runtime,
      analystChildInput(job, { invocation }),
      job.workSignal,
    );
    await saveControllerFact(join(job.root, 'runtime-exit.json'), result);
    controllerHostProof(job.config, { mode: 'local', unit: job.unit });
    return await runtimeRecord(job.directory, 'analysis-output.json', analysisOutputSchema);
  } finally {
    await provider?.cleanup();
  }
};

/** Refuse a local plan analysis or a replay of a local session that may already have run. */
const localLaunchRefusal = (request: {
  planAuth: boolean;
  recorded: unknown;
  launched: unknown;
}): ControllerOperationError | Error | undefined => {
  const { planAuth, recorded, launched } = request;
  if (recorded !== null) {
    return undefined;
  }
  if (analysisPlanRefused(planAuth)) {
    return new ControllerOperationError(
      'SANDBOX_FEATURE_UNSUPPORTED',
      'A Claude plan analysis needs an API key; connect one and retry the analysis.',
    );
  }
  if (launched) {
    return new Error(
      'The local analyst may already have run; its output is uncertain and is not replayed.',
    );
  }
  return undefined;
};

/** Run the analyst once, or resume the output a previous controller already recorded. */
export const runAnalyst = async (job: AnalysisJob, prepared: PreparedAnalysis) => {
  const planAuth = await analysisUsesPlan(job);
  const recorded = await runtimeRecord(job.directory, 'analysis-output.json', analysisOutputSchema);
  const launched = await optionalControllerFact(
    join(job.root, 'launch.json'),
    analysisLaunchSchema,
  );
  const refusal = localLaunchRefusal({ planAuth, recorded, launched });
  if (refusal) {
    if (refusal instanceof ControllerOperationError) {
      await reportControllerError(job.config, refusal, { scope: job.scope });
    }
    throw refusal;
  }
  const model = await analysisModel(job, prepared, planAuth);
  return {
    output: recorded ?? (await executeAnalyst(job, prepared, model)),
    resumingPublication: recorded !== null,
  };
};

export type AnalystResult = Awaited<ReturnType<typeof runAnalyst>>;
