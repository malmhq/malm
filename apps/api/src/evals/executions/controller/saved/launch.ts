import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { ApiError, canonicalJson, sameJson, sha256, toJsonValue } from '@malm/contracts';
import {
  controllerTrialCheckpointSchema,
  controllerSavedTrialCheckpointSchema,
  controllerSavedGradeInvocationSchema,
  controllerSavedJudgeInvocationSchema,
} from '@malm/eval-contracts';
import { grantControllerReviewerLaunch } from '../actions/reviewer.ts';
import {
  grantControllerSavedTransfer,
  recoverControllerSavedTransfer,
  grantControllerSavedGrade,
} from '../actions/saved-grade.ts';
import { readControllerSavedMetadata } from '../../../results/controller-saved.ts';
import { saveControllerFact } from '../state.ts';
import { runBoundedChild } from '../runtime/child.ts';
import { reclaimTreeFromRuntime } from '../runtime-directory.ts';
import { placeControllerReviewer } from '../reviewers/runtime.ts';
import { savedReviewerOwner } from './reviewer-owner.ts';
import { stageControllerObservation } from '../observation-grading.ts';
import { controllerSavedIntentSchema } from './saved.schema.ts';
import { stageControllerSavedFiles } from './files.ts';
import { closeSavedTrial, type SavedTrialSite } from './context.ts';
import { planSavedReviewer } from './reviewer-plan.ts';
import { prepareProviderReview } from '../reviewers/provider.ts';

/** The sealed inputs one trial is graded from. */
export type SavedInputs = Awaited<ReturnType<typeof readSavedInputs>>;
export type SavedLaunch = NonNullable<Awaited<ReturnType<typeof planSavedLaunch>>>;

/** Grant transfer budget: from the live lease, or from the original grant of a recovered review. */
export const grantSavedTransfer = async (site: SavedTrialSite, bytes: number, operations = 1) => {
  const { run, work, trial, intent } = site;
  if (work.eligible || !run.action.automatic_trial_id) {
    await grantControllerSavedTransfer(
      run.pool,
      { scope: run.scope, trial: trial.trial_id },
      { bytes, operations },
    );
    return;
  }
  if (!intent) {
    throw new ApiError(
      409,
      'EXECUTION_OWNERSHIP_STALE',
      'Fresh saved work requires its live owner and lease.',
    );
  }
  await recoverControllerSavedTransfer(
    run.pool,
    { scope: run.scope, trial: trial.trial_id },
    { invocation: intent.invocation_sha256, bytes, operations },
  );
};

const readBaseline = async (site: SavedTrialSite) => {
  const { run, trial } = site;
  if (!trial.baseline_checkpoint) {
    return null;
  }
  await grantSavedTransfer(site, trial.baseline_checkpoint.bytes);
  return readControllerSavedMetadata(
    run.store,
    run.config.S3_BUCKET,
    trial.baseline_checkpoint,
    controllerSavedTrialCheckpointSchema,
    run.signal,
  );
};

/** Stage the observation copies once, into whatever tree the trial grades by then. */
const observer = (
  site: SavedTrialSite,
  source: z.infer<typeof controllerTrialCheckpointSchema>,
  baseline: z.infer<typeof controllerSavedTrialCheckpointSchema> | null,
) => {
  const attempt = baseline?.attempt ?? source.attempts[0];
  let staged: ReturnType<typeof stageControllerObservation> | undefined;
  return () => {
    if (!attempt) {
      throw new Error('Saved grading needs its sealed trial attempt.');
    }
    const { run, work, trial, target } = site;
    staged ??= stageControllerObservation({
      config: run.config,
      pool: run.pool,
      scope: run.scope,
      work,
      trial,
      attempt,
      target,
      baseline,
    });
    return staged;
  };
};

export const readSavedInputs = async (site: SavedTrialSite) => {
  const { run, trial } = site;
  await grantSavedTransfer(site, trial.native_checkpoint.bytes);
  const source = await readControllerSavedMetadata(
    run.store,
    run.config.S3_BUCKET,
    trial.native_checkpoint,
    controllerTrialCheckpointSchema,
    run.signal,
  );
  const baseline = await readBaseline(site);
  const invocation = controllerSavedGradeInvocationSchema.parse({
    protocol: 'controller_saved_grade_v1',
    scope: run.scope,
    directory: join(site.directory, 'runtime'),
    source_checkpoint: trial.native_checkpoint,
    source,
    baseline,
    revision: {
      trial_id: trial.trial_id,
      attempt: trial.attempt,
      grade_id: trial.grade_id,
      created_at: trial.created_at,
    },
  });
  return {
    source,
    baseline,
    /** The files the trial already holds: its baseline's, else its source's. */
    staged: baseline?.files ?? source.files,
    invocation,
    observe: observer(site, source, baseline),
  };
};

/** The launch fingerprint: its recipe is persisted in launch markers and must never change. */
const expectedIntent = (
  site: SavedTrialSite,
  invocation: SavedInputs['invocation'],
  reviewed: NonNullable<Awaited<ReturnType<typeof planSavedReviewer>>>,
) => {
  const { reviewer, model } = reviewed;
  // A reviewed launch binds its model credential; a local review has no reviewer plan to bind.
  const fingerprint = model
    ? canonicalJson(
        toJsonValue({
          invocation,
          reviewer: reviewer ? { operation: reviewer.operation, intent: reviewer.intent } : null,
          model_nonce_sha256: sha256(Buffer.from(model.nonce)),
          model_base_url: model.base_url,
        }),
      ).hash
    : canonicalJson(toJsonValue(invocation)).hash;
  return controllerSavedIntentSchema.parse({
    scope: site.run.scope,
    artifact_sha256: site.run.action.artifact_sha256,
    trial_id: site.trial.trial_id,
    grade_id: site.trial.grade_id,
    invocation_sha256: fingerprint,
    unit: site.unit,
  });
};

/** Plan the reviewer and the launch marker. Undefined once the trial is closed. */
export const planSavedLaunch = async (site: SavedTrialSite, inputs: SavedInputs) => {
  const reviewed = await planSavedReviewer(site);
  if (!reviewed) {
    return undefined;
  }
  const expected = expectedIntent(site, inputs.invocation, reviewed);
  const { intent, issued, trial } = site;
  if (
    (intent && !sameJson(intent, expected)) ||
    (issued && !sameJson(issued, expected)) ||
    (trial.request_sha256 && trial.request_sha256 !== expected.invocation_sha256)
  ) {
    throw new Error('Saved grading changed its original input or launch marker.');
  }
  return { ...reviewed, expected };
};

/** A queued trial launches only while eligible and leased. Returns false once it is closed. */
const launchAllowed = async (site: SavedTrialSite) => {
  const { run, work } = site;
  if (work.eligible && !run.workSignal.aborted) {
    return true;
  }
  if (!work.cancelled && work.organization_live) {
    throw new Error('Saved grading stopped before its launch was granted.');
  }
  await closeSavedTrial(run, site.trial.trial_id, work.cancelled);
  return false;
};

/** Place the reviewer and grant its launch once; null when the trial is only graded. */
/** The sealed reviewer entry every saved review runs. */
const sealedReviewEntry = 'controller-judge.js' as const;

type PreparedProviderReview = Awaited<ReturnType<typeof prepareProviderReview>>;
const noCleanup = () => Promise.resolve();

/** A provider organization's reviewer runs in the sandbox its trials use. */
const providerReview = (site: SavedTrialSite, agent: SavedLaunch['agent']) => {
  const { run, trial } = site;
  if (!run.sandboxProvider) {
    return Promise.resolve<PreparedProviderReview | undefined>(undefined);
  }
  if (!agent) {
    throw new Error('A provider review requires its frozen reviewer agent.');
  }
  return prepareProviderReview({
    config: run.runtime,
    pool: run.pool,
    scope: run.scope,
    agent,
    provider: run.sandboxProvider,
    directory: site.directory,
    sessionId: trial.grade_id,
    signal: run.workSignal,
  });
};

const judgeInvocation = (
  site: SavedTrialSite,
  inputs: SavedInputs,
  {
    launch,
    placement,
    prepared,
  }: {
    launch: SavedLaunch & { model: NonNullable<SavedLaunch['model']> };
    placement: Awaited<ReturnType<typeof placeControllerReviewer>> | null;
    prepared: PreparedProviderReview | undefined;
  },
) => {
  const { run } = site;
  return controllerSavedJudgeInvocationSchema.parse({
    ...inputs.invocation,
    protocol: 'controller_saved_judge_v1',
    reviewer: launch.agent,
    placement,
    ...(prepared ? { provider: prepared.sandbox } : {}),
    python: run.config.CONTROLLER_PYTHON,
    model_base_url: launch.model.base_url,
    model_nonce: launch.model.nonce,
  });
};

/** A placed reviewer's launch is granted once, so a session is never replayed. */
const grantReviewLaunch = async (site: SavedTrialSite, launch: SavedLaunch) => {
  const { run, trial } = site;
  if (launch.local) {
    return;
  }
  if (!(await grantControllerReviewerLaunch(run.pool, run.scope, trial.trial_id))) {
    throw new Error('Reviewer launch was already granted; preserve the original session.');
  }
};

const reviewInvocationFor = async (
  site: SavedTrialSite,
  inputs: SavedInputs,
  launch: SavedLaunch,
) => {
  const { run, trial } = site;
  const { reviewer, model, local } = launch;
  if (!model) {
    return { review: null, cleanup: noCleanup };
  }
  // A controller-local reviewer runs in this container: local Docker runs its own container;
  // a provider organization runs the sandbox of the provider it selected for trials.
  let placement = null;
  if (!local) {
    if (!reviewer) {
      throw new Error('A placed reviewer requires its frozen reviewer plan.');
    }
    placement = await placeControllerReviewer(
      { config: run.runtime, owner: savedReviewerOwner(run.pool), scope: run.scope },
      { trial: { ...trial, context_id: trial.grade_id }, reviewer },
      run.workSignal,
    );
  }
  const prepared = local ? await providerReview(site, launch.agent) : undefined;
  const cleanup = prepared?.cleanup ?? noCleanup;
  try {
    const review = judgeInvocation(site, inputs, {
      launch: { ...launch, model },
      placement,
      prepared,
    });
    await grantReviewLaunch(site, launch);
    return { review, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
};

/** The sealed child a queued trial runs: a local review, a placed review, or the offline grade. */
const launchChildInput = (run: {
  site: SavedTrialSite;
  inputs: SavedInputs;
  launch: SavedLaunch;
  review: Awaited<ReturnType<typeof reviewInvocationFor>>['review'];
}) => {
  const { site, inputs, launch, review } = run;
  const base = { unit: site.unit, directory: site.target };
  if (!review) {
    return {
      ...base,
      entry: 'controller-grade.js' as const,
      invocation: inputs.invocation,
      diskMiB: site.run.action.resources.disk_mib,
    };
  }
  if (launch.local) {
    return {
      ...base,
      entry: sealedReviewEntry,
      invocation: review,
      local: true as const,
    };
  }
  const placement = review.placement;
  if (!placement) {
    throw new Error('A placed review requires its reviewer placement.');
  }
  return {
    ...base,
    entry: sealedReviewEntry,
    invocation: review,
    diskMiB: site.run.action.resources.disk_mib,
    reviewer: { name: placement.identity.name, node: placement.identity.node_name },
  };
};

/**
 * Stage, mark and grant a queued trial once, then run its grading child. Returns false once the
 * trial is closed; a started trial passes through untouched.
 */
export const launchQueuedTrial = async (
  site: SavedTrialSite,
  inputs: SavedInputs,
  launch: SavedLaunch,
) => {
  const { run, trial } = site;
  if (trial.state !== 'queued') {
    return true;
  }
  if (!(await launchAllowed(site))) {
    return false;
  }
  await run.confirm(site.unit);
  if (!site.intent) {
    await stageControllerSavedFiles(
      run,
      { directory: site.target, files: inputs.staged, authorization: site.authorization },
      run.workSignal,
    );
    await saveControllerFact(join(site.directory, 'grade-requested.json'), launch.expected);
  }
  // A resumed attempt may still own the staged tree; the controller reads
  // and writes observation copies inside it.
  await reclaimTreeFromRuntime(site.target);
  await inputs.observe();
  const granted = await grantControllerSavedGrade(
    run.pool,
    { scope: run.scope, trial: trial.trial_id },
    launch.expected.invocation_sha256,
  );
  if (!granted) {
    throw new Error('Saved launch grant is uncertain; inspect the original revision.');
  }
  await saveControllerFact(join(site.directory, 'launch-requested.json'), launch.expected);
  const { review, cleanup } = await reviewInvocationFor(site, inputs, launch);
  let result;
  try {
    result = await runBoundedChild(
      run.runtime,
      launchChildInput({ site, inputs, launch, review }),
      run.workSignal,
    );
  } finally {
    await cleanup();
  }
  await saveControllerFact(join(site.directory, `grade-exit-${randomUUID()}.json`), result);
  await run.confirm(site.unit);
  return true;
};
