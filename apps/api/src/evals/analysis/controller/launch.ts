import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { analysisExecutionSchema, controllerReviewerPlacementSchema } from '@malm/eval-contracts';
import { analysisReviewerContext, withAnalysisController } from '../controller.ts';
import { executions } from '../../database/tables/executions.ts';
import { launchAnalysisReviewer } from '../reviewer.ts';
import { analysisOutputSchema, analysisLaunchSchema } from './controller.schema.ts';
import type { PreparedAnalysis } from './prepare.ts';
import {
  analysisPlanRefused,
  analystChildInput,
  analystRoute,
  type AnalystRoute,
} from './route.ts';
import type { AnalysisJob } from './job.ts';
import { runtimeRecord } from './runtime.ts';
import { sandbox } from '../../executions/controller/sandbox/adapter.ts';
import { copyAnalysisPlanSecret, removeAnalysisPlanSecret } from './plan-secret.ts';
import { optionalControllerFact, saveControllerFact } from '../../executions/controller/state.ts';
import { runBoundedChild } from '../../executions/controller/runtime/child.ts';
import {
  ControllerOperationError,
  reportControllerError,
} from '../../executions/controller/diagnostics.ts';
import { controllerHostProof } from '../../executions/controller/runtime/host-proof.ts';
import { controllerModelCredential } from '../../executions/controller/model.ts';
import { planControllerReviewer } from '../../executions/controller/reviewers/plan.ts';
import { captureSavedReviewer } from '../../executions/controller/reviewers/capture.ts';
import { prepareProviderReview } from '../../executions/controller/reviewers/provider.ts';
import {
  placeControllerReviewer,
  stopSavedReviewer,
} from '../../executions/controller/reviewers/runtime.ts';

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
    planAuth,
  });
  const plan_auth = {
    execution_id: job.row.execution_id,
    org_id: job.row.org_id,
    analysis_id: job.row.id,
  };
  return planAuth ? { ...model, network: { ...model.network, plan_auth } } : model;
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

/** A provider organization runs the analyst in its own sandbox; local Docker runs a container. */
const analystProvider = async (job: AnalysisJob, route: AnalystRoute) =>
  route === 'local' && job.sandboxProvider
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
    : undefined;

const analystChild = (
  job: AnalysisJob,
  {
    prepared,
    route,
    placement,
    recovery,
    model,
    provider,
  }: {
    prepared: PreparedAnalysis;
    route: AnalystRoute;
    placement: Awaited<ReturnType<typeof startAnalyst>>['placement'];
    recovery: Awaited<ReturnType<typeof startAnalyst>>['recovery'];
    model: AnalysisModel;
    provider: Awaited<ReturnType<typeof analystProvider>>;
  },
) =>
  runBoundedChild(
    job.runtime,
    analystChildInput(job, {
      invocation: analysisExecutionSchema.parse({
        ...prepared.frozen.invocation,
        protocol: 'analysis_execute_v1',
        input_sha256: prepared.inputSha256,
        placement,
        ...(provider ? { provider: provider.sandbox } : {}),
        python: job.config.CONTROLLER_PYTHON,
        model_base_url: model.base_url,
        model_nonce: model.nonce,
        ...(recovery ? { recovery } : {}),
      }),
      route,
      ...(placement && route === 'placed'
        ? { reviewer: { name: placement.identity.name, node: placement.identity.node_name } }
        : {}),
    }),
    recovery ? job.signal : job.workSignal,
  );

/**
 * Place the analyst and record its launch before any model session can start. A
 * controller-local organization skips the placement and its launch grant.
 */
const executeAnalyst = async (
  job: AnalysisJob,
  prepared: PreparedAnalysis,
  { model, reviewer }: { model: AnalysisModel; reviewer: AnalysisReviewer | null },
) => {
  const route = analystRoute(job.sandboxMode, reviewer);
  const { placement, recovery } = await startAnalyst(job, prepared, { route, reviewer });
  const provider = await analystProvider(job, route);
  if (route !== 'local' && !placement) {
    await provider?.cleanup();
    throw new Error('A placed analyst requires its reviewer placement.');
  }
  let result;
  try {
    result = await analystChild(job, {
      prepared,
      route,
      placement,
      recovery,
      model,
      provider,
    });
  } finally {
    await provider?.cleanup();
  }
  await saveControllerFact(join(job.root, 'runtime-exit.json'), result);
  await controllerHostProof(job.config, {
    mode: route === 'local' ? 'local' : 'kubernetes',
    unit: job.unit,
  });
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
    planAuth,
    placesPod,
  }: { prepared: PreparedAnalysis; planAuth: boolean; placesPod: boolean },
) => {
  if (!planAuth || !placesPod || prepared.observed.reviewer?.launch_requested === true) {
    return undefined;
  }
  return { config: job.config, analysisId: job.row.id, orgId: job.row.org_id };
};

/** Refuse a local plan analysis or a replay of a local session that may already have run. */
const localLaunchRefusal = (request: {
  route: AnalystRoute;
  planAuth: boolean;
  recorded: unknown;
  launched: unknown;
}): ControllerOperationError | Error | undefined => {
  const { route, planAuth, recorded, launched } = request;
  if (recorded !== null) {
    return undefined;
  }
  if (analysisPlanRefused(route, planAuth)) {
    return new ControllerOperationError(
      'SANDBOX_FEATURE_UNSUPPORTED',
      'A Claude plan analysis needs Malm’s Kubernetes sandbox; this organization runs analyses in local Docker or a provider sandbox.',
    );
  }
  if (route === 'local' && launched) {
    return new Error(
      'The local analyst may already have run; its output is uncertain and is not replayed.',
    );
  }
  return undefined;
};

/** Run the analyst once, or resume the output a previous controller already recorded. */
export const runAnalyst = async (job: AnalysisJob, prepared: PreparedAnalysis) => {
  const planAuth = await analysisUsesPlan(job);
  const route = analystRoute(job.sandboxMode, prepared.observed.reviewer ?? null);
  const recorded = await runtimeRecord(job.directory, 'analysis-output.json', analysisOutputSchema);
  const launched = await optionalControllerFact(
    join(job.root, 'launch.json'),
    analysisLaunchSchema,
  );
  const refusal = localLaunchRefusal({ route, planAuth, recorded, launched });
  if (refusal) {
    if (refusal instanceof ControllerOperationError) {
      await reportControllerError(job.config, refusal, { scope: job.scope });
    }
    throw refusal;
  }
  const planSecret = analystPlanSecret(job, { prepared, planAuth, placesPod: recorded === null });
  if (planSecret) {
    await copyAnalysisPlanSecret(planSecret);
  }
  try {
    const model = await analysisModel(job, prepared, planAuth);
    const reviewer = route === 'local' ? null : await planAnalysisReviewer(job, prepared, model);
    await assertLaunchHistory(job, prepared, reviewer);
    return {
      output: recorded ?? (await executeAnalyst(job, prepared, { model, reviewer })),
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
