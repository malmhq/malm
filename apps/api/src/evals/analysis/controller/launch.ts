import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import {
  agentRunsOnPlan,
  analysisExecutionSchema,
  controllerReviewerPlacementSchema,
  type PlanAuth,
} from '@malm/eval-contracts';
import { analysisReviewerContext, withAnalysisController } from '../controller.ts';
import { executions } from '../../database/tables/executions.ts';
import { launchAnalysisReviewer } from '../reviewer.ts';
import { analysisOutputSchema, analysisLaunchSchema } from './controller.schema.ts';
import type { PreparedAnalysis } from './prepare.ts';
import {
  analystChildInput,
  analystProofMode,
  analystRoute,
  localAnalystPlanLogin,
  localLaunchRefusal,
  placedAnalystReviewer,
  type AnalystRoute,
} from './route.ts';
import type { AnalysisJob } from './job.ts';
import { runtimeRecord } from './runtime.ts';
import { sandbox } from '../../executions/controller/sandbox/adapter.ts';
import { copyAnalysisPlanSecret, removeAnalysisPlanSecret } from './plan-secret.ts';
import { optionalControllerFact, saveControllerFact } from '../../executions/controller/state.ts';
import { runBoundedChild } from '../../executions/controller/runtime/child.ts';
import { controllerHostProof } from '../../executions/controller/runtime/host-proof.ts';
import { controllerModelCredential } from '../../executions/controller/model.ts';
import { planControllerReviewer } from '../../executions/controller/reviewers/plan.ts';
import { captureSavedReviewer } from '../../executions/controller/reviewers/capture.ts';
import {
  placeControllerReviewer,
  stopSavedReviewer,
} from '../../executions/controller/reviewers/runtime.ts';

/** An analyst of the execution's plan kind runs on the plan login, as its reviewers do. */
const analysisPlan = async (job: AnalysisJob): Promise<PlanAuth | null> =>
  (await withAnalysisController(job.pool, job.scope, async (client) => {
    const [execution] = await client
      .select({ plan: executions.plan })
      .from(executions)
      .where(
        and(eq(executions.org_id, job.scope.org_id), eq(executions.id, job.scope.execution_id)),
      );
    return agentRunsOnPlan(execution?.plan, job.row.reviewer_agent) ? execution?.plan : null;
  })) ?? null;

const analysisModel = async (
  job: AnalysisJob,
  { observed, anchor }: PreparedAnalysis,
  plan: PlanAuth | null,
) => {
  const model = await controllerModelCredential({
    config: job.runtime,
    pool: job.pool,
    owner: {
      org_id: job.row.org_id,
      execution_id: job.row.execution_id,
      request_id: job.row.id,
      controller_id: job.row.controller_id,
      controller_epoch: 1,
      trial_id: anchor.trial_id,
      attempt: anchor.attempt,
      purpose: 'analysis',
    },
    agent: job.row.reviewer_agent,
    directory: job.root,
    existingOnly: observed.reviewer?.launch_requested === true,
    plan,
  });
  const plan_auth = {
    execution_id: job.row.execution_id,
    org_id: job.row.org_id,
    analysis_id: job.row.id,
  };
  return plan ? { ...model, network: { ...model.network, plan_auth } } : model;
};

type AnalysisModel = Awaited<ReturnType<typeof analysisModel>>;

const planAnalysisReviewer = (
  job: AnalysisJob,
  { observed, anchor }: PreparedAnalysis,
  model: AnalysisModel,
) =>
  planControllerReviewer(
    { config: job.runtime, owner: job.owner, scope: job.scope },
    {
      ...anchor,
      context_id: analysisReviewerContext(job.scope),
      state: 'queued',
      reviewer: observed.reviewer,
    },
    { directory: job.root, network: model.network, agent: job.row.reviewer_agent.kind },
  );

type AnalysisReviewer = Awaited<ReturnType<typeof planAnalysisReviewer>>;

const assertLaunchHistory = async (
  job: AnalysisJob,
  prepared: PreparedAnalysis,
  reviewer: AnalysisReviewer | null,
) => {
  const launched = await optionalControllerFact(
    join(job.root, 'launch.json'),
    analysisLaunchSchema,
  );
  if (
    launched &&
    ((reviewer !== null && !reviewer.launch_requested) ||
      launched.input_sha256 !== prepared.inputSha256 ||
      launched.source_sha256 !== job.identity.sha256 ||
      launched.settings_sha256 !== job.row.settings_sha256)
  ) {
    throw new Error(
      'Local launch history and SQL differ. Retain the original reviewer without replay.',
    );
  }
};

/** Stop and capture an analyst a previous controller launched, then resume it without replay. */
const recoverLaunchedAnalyst = async (
  job: AnalysisJob,
  prepared: PreparedAnalysis,
  reviewer: AnalysisReviewer,
) => {
  await stopSavedReviewer(
    { config: job.runtime, owner: job.owner, scope: job.scope },
    { trial: prepared.anchor.trial_id, reviewer },
  );
  const recovery = {
    capture: await captureSavedReviewer(job.runtime, reviewer, job.root),
    status: prepared.observed.cancel_requested_at ? ('cancelled' as const) : ('unknown' as const),
  };
  if (!reviewer.identity) {
    throw new Error('A launched analyst has no recorded sandbox; retain its original intent.');
  }
  const placement = controllerReviewerPlacementSchema.parse({
    ...sandbox.grant(reviewer.operation.scope, reviewer.intent, reviewer.identity),
    context_id: reviewer.operation.context_id,
    environment: {
      ...reviewer.operation.environment,
      kubeconfig: job.runtime.CONTROLLER_CHILD_KUBECONFIG,
    },
  });
  return { placement, recovery };
};

/** Place the analyst and record its launch before any model session can start. */
const placeAnalyst = async (
  job: AnalysisJob,
  prepared: PreparedAnalysis,
  reviewer: AnalysisReviewer,
) => {
  // After shutdown no placement or model launch may happen. The catch leaves the claimed
  // preparation to the next controller rather than settling it here.
  job.shutdown.throwIfAborted();
  job.workSignal.throwIfAborted();
  const placement = await placeControllerReviewer(
    { config: job.runtime, owner: job.owner, scope: job.scope },
    {
      trial: {
        ...prepared.anchor,
        context_id: analysisReviewerContext(job.scope),
        state: 'queued',
        reviewer,
      },
      reviewer,
    },
    job.workSignal,
  );
  job.shutdown.throwIfAborted();
  await launchAnalysisReviewer(job.pool, job.scope);
  await saveControllerFact(join(job.root, 'launch.json'), {
    input_sha256: prepared.inputSha256,
    source_sha256: job.identity.sha256,
    settings_sha256: job.row.settings_sha256,
  });
  return { placement, recovery: undefined };
};

/** A controller-local analyst starts as this container's own child, with no sandbox to place. */
const launchLocalAnalyst = async (job: AnalysisJob, prepared: PreparedAnalysis) => {
  job.shutdown.throwIfAborted();
  job.workSignal.throwIfAborted();
  await saveControllerFact(join(job.root, 'launch.json'), {
    input_sha256: prepared.inputSha256,
    source_sha256: job.identity.sha256,
    settings_sha256: job.row.settings_sha256,
  });
  return { placement: null, recovery: undefined };
};

/** Start the analyst on its route: this controller's Docker, a placed pod, or its capture. */
const startAnalyst = async (
  job: AnalysisJob,
  prepared: PreparedAnalysis,
  { route, reviewer }: { route: AnalystRoute; reviewer: AnalysisReviewer | null },
) => {
  if (route === 'local') {
    return launchLocalAnalyst(job, prepared);
  }
  if (!reviewer) {
    throw new Error('A placed analyst requires its reviewer record.');
  }
  return route === 'recovery'
    ? recoverLaunchedAnalyst(job, prepared, reviewer)
    : placeAnalyst(job, prepared, reviewer);
};

/**
 * Place the analyst and record its launch before any model session can start. A
 * controller-local organization skips the placement and its launch grant.
 */
const executeAnalyst = async (
  job: AnalysisJob,
  prepared: PreparedAnalysis,
  {
    model,
    reviewer,
    plan,
  }: { model: AnalysisModel; reviewer: AnalysisReviewer | null; plan: PlanAuth | null },
) => {
  const route = analystRoute(job.sandboxMode, reviewer);
  const planLogin = await localAnalystPlanLogin(job, route, plan);
  const { placement, recovery } = await startAnalyst(job, prepared, { route, reviewer });
  const invocation = analysisExecutionSchema.parse({
    ...prepared.frozen.invocation,
    protocol: 'analysis_execute_v1',
    input_sha256: prepared.inputSha256,
    placement,
    python: job.config.CONTROLLER_PYTHON,
    model_base_url: model.base_url,
    model_nonce: model.nonce,
    ...(planLogin ? { plan_login_file: planLogin } : {}),
    ...(recovery ? { recovery } : {}),
  });
  if (route !== 'local' && !placement) {
    throw new Error('A placed analyst requires its reviewer placement.');
  }
  const result = await runBoundedChild(
    job.runtime,
    analystChildInput(job, {
      invocation,
      route,
      ...placedAnalystReviewer(placement, route),
    }),
    recovery ? job.signal : job.workSignal,
  );
  await saveControllerFact(join(job.root, 'runtime-exit.json'), result);
  await controllerHostProof(job.config, { mode: analystProofMode(route), unit: job.unit });
  return runtimeRecord(job.directory, 'analysis-output.json', analysisOutputSchema);
};

/**
 * The analyst's own copy of the plan token, only when a new analyst pod will mount it: a recorded
 * output or an already launched analyst never does.
 */
const analystPlanSecret = (
  job: AnalysisJob,
  {
    prepared,
    plan,
    placesPod,
  }: { prepared: PreparedAnalysis; plan: PlanAuth | null; placesPod: boolean },
) => {
  if (!plan || !placesPod || prepared.observed.reviewer?.launch_requested === true) {
    return undefined;
  }
  return { config: job.config, analysisId: job.row.id, orgId: job.row.org_id };
};

/** Run the analyst once, or resume the output a previous controller already recorded. */
export const runAnalyst = async (job: AnalysisJob, prepared: PreparedAnalysis) => {
  const plan = await analysisPlan(job);
  const route = analystRoute(job.sandboxMode, prepared.observed.reviewer ?? null);
  const recorded = await runtimeRecord(job.directory, 'analysis-output.json', analysisOutputSchema);
  const launched = await optionalControllerFact(
    join(job.root, 'launch.json'),
    analysisLaunchSchema,
  );
  const refusal = localLaunchRefusal({ route, recorded, launched });
  if (refusal) {
    throw refusal;
  }
  const planSecret = analystPlanSecret(job, {
    prepared,
    plan,
    placesPod: route !== 'local' && recorded === null,
  });
  if (planSecret) {
    await copyAnalysisPlanSecret(planSecret);
  }
  try {
    const model = await analysisModel(job, prepared, plan);
    const reviewer = route === 'local' ? null : await planAnalysisReviewer(job, prepared, model);
    await assertLaunchHistory(job, prepared, reviewer);
    return {
      output: recorded ?? (await executeAnalyst(job, prepared, { model, reviewer, plan })),
      resumingPublication: recorded !== null,
    };
  } finally {
    // Success, failure, cancellation and shutdown all end here. A failed delete must not replace
    // the analysis outcome: the next sweep removes it.
    if (planSecret) {
      await removeAnalysisPlanSecret(planSecret).catch(() => undefined);
    }
  }
};

export type AnalystResult = Awaited<ReturnType<typeof runAnalyst>>;
