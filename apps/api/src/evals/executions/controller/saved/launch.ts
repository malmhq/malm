import { join } from 'node:path';
import type { z } from 'zod';
import { InvariantError, canonicalJson, parseJson, sha256, toJsonValue } from '@malm/contracts';
import {
  controllerTrialCheckpointSchema,
  controllerSavedTrialCheckpointSchema,
  controllerSavedGradeInvocationSchema,
  evalAgentDelivery,
  controllerSavedReviewInvocationSchema,
} from '@malm/eval-contracts';
import {
  grantControllerSavedTransfer,
  grantControllerSavedGrade,
  releaseSavedReviewSlot,
} from '../actions/saved-grade.ts';
import { readControllerSavedMetadata } from '../../../results/controller-saved.ts';
import { runBoundedChild } from '../runtime/child.ts';
import { reclaimTreeFromRuntime } from '../runtime-directory.ts';
import { stageControllerObservation } from '../observation-grading.ts';
import { stageControllerSavedFiles } from './files.ts';
import { closeSavedTrial, type SavedTrialSite } from './context.ts';
import { planSavedReviewer } from './reviewer-plan.ts';
import { deliveredModelKey } from '../runtime/provider-runtime.ts';
import { startProviderReview } from '../reviewers/provider.ts';
import { ControllerOperationError, isUnrecoverableControllerCode } from '../diagnostics.ts';
import { savedChildFailureSchema } from '../launch-failure.schema.ts';

/** The sealed inputs one trial is graded from. */
export type SavedInputs = Awaited<ReturnType<typeof readSavedInputs>>;
export type SavedLaunch = NonNullable<Awaited<ReturnType<typeof planSavedLaunch>>>;

/** Charge a read against the saved action's transfer allowance. */
export const grantSavedTransfer = (site: SavedTrialSite, bytes: number, operations = 1) =>
  grantControllerSavedTransfer(
    site.run.pool,
    { scope: site.run.scope, trial: site.trial.trial_id },
    { bytes, operations },
  );

const readBaseline = async (site: SavedTrialSite) => {
  const { run, trial } = site;
  if (!trial.baseline_checkpoint) {
    return null;
  }
  await grantSavedTransfer(site, trial.baseline_checkpoint.bytes);
  return readControllerSavedMetadata({
    store: run.store,
    bucket: run.config.S3_BUCKET,
    ref: trial.baseline_checkpoint,
    schema: controllerSavedTrialCheckpointSchema,
    signal: run.signal,
  });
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
      throw new InvariantError('Saved grading needs its sealed trial attempt.');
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
  const source = await readControllerSavedMetadata({
    store: run.store,
    bucket: run.config.S3_BUCKET,
    ref: trial.native_checkpoint,
    schema: controllerTrialCheckpointSchema,
    signal: run.signal,
  });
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

/** The launch fingerprint recorded with the trial's grant. */
const launchFingerprint = (
  invocation: SavedInputs['invocation'],
  reviewed: NonNullable<Awaited<ReturnType<typeof planSavedReviewer>>>,
) => {
  const { model } = reviewed;
  return model
    ? canonicalJson(
        toJsonValue({
          invocation,
          model_nonce_sha256: sha256(Buffer.from(model.nonce)),
          model_base_url: model.base_url,
        }),
      ).hash
    : canonicalJson(toJsonValue(invocation)).hash;
};

/** Plan the reviewer and the launch fingerprint. Undefined once the trial is closed. */
export const planSavedLaunch = async (site: SavedTrialSite, inputs: SavedInputs) => {
  const reviewed = await planSavedReviewer(site);
  return reviewed && { ...reviewed, fingerprint: launchFingerprint(inputs.invocation, reviewed) };
};

/** A queued trial launches only while eligible. Returns false once it is closed. */
const launchAllowed = async (site: SavedTrialSite) => {
  const { run, work } = site;
  if (work.eligible && !run.workSignal.aborted) {
    return true;
  }
  if (!work.cancelled && work.organization_live) {
    throw new InvariantError('Saved grading stopped before its launch was granted.');
  }
  await closeSavedTrial(run, site.trial.trial_id, work.cancelled);
  return false;
};

/** The sealed reviewer entry every saved review runs. */
const sealedReviewEntry = 'controller-judge.js' as const;

type PreparedProviderReview = Awaited<ReturnType<typeof startProviderReview>>;
const noCleanup = () => Promise.resolve();

/** How long after the first refusal a review is still queued again. */
const reviewRoomRetryMs = 3_600_000;

/** When each review was first refused. shortcut: a restarted controller gives them a new hour. */
export const firstRefusals = new Map<string, number>();

/** Whether a refusal would still queue the review again, so it need not wait inside the provider. */
export const requeuesRefusedReview = (gradeId: string) =>
  Date.now() - (firstRefusals.get(gradeId) ?? Date.now()) < reviewRoomRetryMs;

/** A provider organization's reviewer runs in the sandbox its trials use. */
const providerReview = (
  site: SavedTrialSite,
  agent: SavedLaunch['agent'],
  failWhenFull: boolean,
) => {
  const { run, trial } = site;
  if (!run.sandboxProvider) {
    return Promise.resolve<PreparedProviderReview | undefined>(undefined);
  }
  if (!agent) {
    throw new InvariantError('A provider review requires its frozen reviewer agent.');
  }
  return startProviderReview({
    config: run.runtime,
    pool: run.pool,
    scope: run.scope,
    agent,
    provider: run.sandboxProvider,
    directory: site.directory,
    sessionId: trial.grade_id,
    signal: run.workSignal,
    failWhenFull,
  });
};

/** A sandbox with no header proxy cannot swap the nonce, so its container carries the model key like a trial. */
export const localModelKey = async (
  run: Pick<SavedTrialSite['run'], 'runtime' | 'pool' | 'scope' | 'sandboxHeaderProxy'>,
  agent: SavedLaunch['agent'],
) => {
  if (!agent) {
    return '';
  }
  return await deliveredModelKey({
    config: run.runtime,
    pool: run.pool,
    scope: run.scope,
    agent,
    delivery: evalAgentDelivery(agent, { headerProxy: run.sandboxHeaderProxy }),
  });
};

const reviewInvocationFor = async (
  site: SavedTrialSite,
  inputs: SavedInputs,
  { launch, failWhenFull }: { launch: SavedLaunch; failWhenFull: boolean },
) => {
  const { run } = site;
  const { model, planLogin } = launch;
  if (!model) {
    return { review: null, cleanup: noCleanup };
  }
  // Every reviewer runs in this controller's own container: local Docker runs this
  // container's reviewer; a provider organization runs the sandbox its trials use.
  const prepared = await providerReview(site, launch.agent, failWhenFull);
  const cleanup = prepared?.cleanup ?? noCleanup;
  try {
    const modelKey = await localModelKey(site.run, launch.agent);
    const review = controllerSavedReviewInvocationSchema.parse({
      ...inputs.invocation,
      protocol: 'controller_saved_judge_v1',
      reviewer: launch.agent,
      ...(prepared ? { provider: prepared.sandbox } : {}),
      python: run.config.CONTROLLER_PYTHON,
      model_base_url: model.base_url,
      model_nonce: model.nonce,
      ...(planLogin ? { plan_login_file: planLogin } : {}),
      ...(modelKey ? { model_key: modelKey } : {}),
    });
    return { review, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
};

/** The sealed child a queued trial runs: the offline grade or a controller-local review. */
const launchChildInput = (run: {
  site: SavedTrialSite;
  inputs: SavedInputs;
  launch: SavedLaunch;
  review: Awaited<ReturnType<typeof reviewInvocationFor>>['review'];
}) => {
  const { site, inputs, review } = run;
  const base = { unit: site.unit, directory: site.target, local: true as const };
  return review
    ? { ...base, entry: sealedReviewEntry, invocation: review }
    : { ...base, entry: 'controller-grade.js' as const, invocation: inputs.invocation };
};

/**
 * In an automatic review, a refusal no retry can fix keeps its own code, so that one trial's
 * review closes at once. A manual action covers several trials, so one does not close it at once.
 */
export const savedChildFailure = (
  { code, stderr }: { code: number | null; stderr: string },
  { automatic }: { automatic: boolean },
) => {
  // The diagnostic receipt redacts this; without it a failed review leaves no cause.
  const unexplained = new InvariantError(
    `The saved grading child exited ${String(code)}. ${stderr.slice(-1500)}`,
  );
  const line = stderr
    .split('\n')
    .find((text) => text.startsWith('{"error":"CONTROLLER_SAVED_GRADE_FAILED"'));
  const failure = line ? savedChildFailureSchema.parse(parseJson(line)) : undefined;
  return automatic && failure?.code && isUnrecoverableControllerCode(failure.code)
    ? new ControllerOperationError(failure.code, failure.message, { cause: unexplained })
    : unexplained;
};

/**
 * Stage and grant a queued trial, then run its grading child. Returns false once the trial is closed.
 * `requeuesRefusal` is decided here once, so a try the hour ends during is not refused for good.
 */
export const launchQueuedTrial = async (
  site: SavedTrialSite,
  inputs: SavedInputs,
  launch: SavedLaunch,
) => {
  const { run, trial } = site;
  if (!(await launchAllowed(site))) {
    return false;
  }
  run.confirm(site.unit);
  await stageControllerSavedFiles(
    run,
    { directory: site.target, files: inputs.staged, trial: trial.trial_id },
    run.workSignal,
  );
  await reclaimTreeFromRuntime(site.target);
  await inputs.observe();
  const granted = await grantControllerSavedGrade(
    run.pool,
    { scope: run.scope, trial: trial.trial_id },
    launch.fingerprint,
  );
  if (!granted) {
    throw new InvariantError('Saved launch grant is uncertain; the trial reruns from the start.');
  }
  // Past the hour the last try waits for a sandbox, as a manual review does.
  const requeuesRefusal =
    Boolean(run.action.automatic_trial_id) && requeuesRefusedReview(trial.grade_id);
  const { review, cleanup } = await reviewInvocationFor(site, inputs, {
    launch,
    failWhenFull: requeuesRefusal,
  });
  try {
    const child = await runBoundedChild(
      run.runtime,
      launchChildInput({ site, inputs, launch, review }),
      run.workSignal,
    );
    if (child.code !== 0) {
      throw savedChildFailure(child, { automatic: Boolean(run.action.automatic_trial_id) });
    }
  } finally {
    await cleanup();
  }
  run.confirm(site.unit);
  if (run.action.automatic_trial_id) {
    await releaseSavedReviewSlot(run.pool, { scope: run.scope, trial: trial.trial_id });
  }
  return { requeuesRefusal };
};
