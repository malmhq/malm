import {
  analysisExecutionSchema,
  analysisStepSchema,
  evalAgentDelivery,
  evalAgentPlan,
  type PlanAuth,
} from '@malm/eval-contracts';
import { recordAnalysisStep } from '../controller.ts';
import { analysisOutputSchema } from './controller.schema.ts';
import type { PreparedAnalysis } from './prepare.ts';
import { analystChildInput, localAnalystPlanLogin } from './route.ts';
import type { AnalysisJob } from './job.ts';
import { runtimeRecord } from './runtime.ts';
import { runBoundedChild } from '../../executions/controller/runtime/child.ts';
import { controllerHostProof } from '../../executions/controller/runtime/host-proof.ts';
import { removePlanLogin } from '../../executions/controller/plan-login.ts';
import { controllerModelCredential } from '../../executions/controller/model.ts';
import { startProviderReview } from '../../executions/controller/reviewers/provider.ts';
import { deliveredModelKey } from '../../executions/controller/runtime/provider-runtime.ts';
import { InvariantError } from '@malm/contracts';

const analysisModel = async (job: AnalysisJob, { anchor }: PreparedAnalysis) =>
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
  });

type AnalysisModel = Awaited<ReturnType<typeof analysisModel>>;

/** A provider organization runs the analyst in its own sandbox; local Docker runs a container. */
const analystProvider = (job: AnalysisJob) =>
  job.sandboxProvider
    ? startProviderReview({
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
  { model, plan }: { model: AnalysisModel; plan: PlanAuth | null },
) => {
  const planLogin = await localAnalystPlanLogin(job, plan);
  job.shutdown.throwIfAborted();
  job.workSignal.throwIfAborted();
  const provider = await analystProvider(job);
  try {
    // A sandbox with no header proxy cannot swap the nonce, so its container carries the model key like a trial.
    // A local model URL (acceptance runs) needs no key: the analyst reaches it directly with the nonce.
    const modelKey = await deliveredModelKey({
      config: job.runtime,
      pool: job.pool,
      scope: job.scope,
      agent: job.row.reviewer_agent,
      delivery: job.runtime.CONTROLLER_LOCAL_MODEL_URL
        ? 'proxy'
        : evalAgentDelivery(job.row.reviewer_agent, { headerProxy: job.sandboxHeaderProxy }),
    });
    const invocation = analysisExecutionSchema.parse({
      ...prepared.frozen.invocation,
      protocol: 'analysis_execute_v1',
      input_sha256: prepared.inputSha256,
      ...(provider ? { provider: provider.sandbox } : {}),
      ...(planLogin ? { plan_login_file: planLogin } : {}),
      python: job.config.CONTROLLER_PYTHON,
      model_base_url: model.base_url,
      model_nonce: model.nonce,
      ...(modelKey ? { model_key: modelKey } : {}),
    });
    job.analyst.launched = true;
    // Recorded one at a time, in the order the child reports them.
    let recorded: Promise<void> = Promise.resolve();
    const child = await runBoundedChild(
      job.runtime,
      {
        ...analystChildInput(job, { invocation }),
        observe: (line) => {
          const step = analysisStepSchema.safeParse(line);
          if (step.success) {
            recorded = recorded
              .then(() => recordAnalysisStep(job.pool, job.scope, step.data))
              // Progress is informational; a failed write must not fail the analysis.
              .catch(() => undefined);
          }
        },
      },
      job.workSignal,
    );
    await recorded;
    controllerHostProof(job.config, { mode: 'local', unit: job.unit });
    const output = await runtimeRecord(job.directory, 'analysis-output.json', analysisOutputSchema);
    if (!output) {
      throw new InvariantError(
        `The analyst left no output (exit ${String(child.code)}). ${child.stderr.slice(-1500)}`,
      );
    }
    return output;
  } finally {
    await provider?.cleanup();
  }
};

/** Run the analyst from the start; a restart reruns it, never resumes it. */
export const runAnalyst = async (job: AnalysisJob, prepared: PreparedAnalysis) => {
  const plan = evalAgentPlan(job.row.reviewer_agent);
  const model = await analysisModel(job, prepared);
  try {
    return await executeAnalyst(job, prepared, { model, plan });
  } finally {
    await removePlanLogin(job.root);
  }
};

export type AnalystResult = Awaited<ReturnType<typeof runAnalyst>>;
