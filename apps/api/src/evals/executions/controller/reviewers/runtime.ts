import type { z } from 'zod';
import { ApiError } from '@malm/contracts';
import type { controllerSavedReviewerSchema, Sandbox } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { sandbox } from '../sandbox/adapter.ts';
import type { ReviewerCall } from './owner.ts';

type Reviewer = z.infer<typeof controllerSavedReviewerSchema>;
/** One trial's saved reviewer. */
type ReviewerTarget = { trial: string; reviewer: Reviewer };

/** A place child stops at 120 s, plus margin for the API server request deadline. */
const REVIEWER_PLACEMENT_WINDOW_MS = 180_000;
/** This process cannot prove absence until its own place children could have finished. */
const processStartedAt = Date.now();
/** The latest place or observe attempt for each reviewer context in this process. */
const placementAttempts = new Map<string, number>();

export const stopSavedReviewer = async ({ config }: ReviewerCall, { reviewer }: ReviewerTarget) => {
  if (!reviewer.identity) {
    throw new Error('Reviewer stop needs its original placed sandbox identity.');
  }
  await sandbox.stop(config, reviewer.operation, reviewer.identity);
};

/** Release only after the saved checkpoint acknowledgement is durable in PostgreSQL. */
export const releaseSavedReviewer = async (call: ReviewerCall, trial: string) => {
  const { config, owner, scope } = call;
  const current = await owner.read(scope, trial);
  const reviewer = current?.reviewer;
  if (!reviewer || reviewer.release_proof || !reviewer.placement_requested) {
    return;
  }
  if (!reviewer.identity || !reviewer.launch_requested || !current.checkpoint) {
    throw new Error('Retain reviewer storage until its original checkpoint is acknowledged.');
  }
  const released = await sandbox.release(config, reviewer.operation, {
    sandbox: reviewer.identity,
    acknowledgementSha256: current.checkpoint.sha256,
  });
  await owner.release(scope, trial, {
    proof: released,
    acknowledgementSha256: current.checkpoint.sha256,
  });
};

/** Stop the sandbox and delete its workspace without a checkpoint acknowledgement. */
const discardReviewerSandbox = async (
  { config, owner, scope }: ReviewerCall,
  { trial, reviewer }: ReviewerTarget,
  identity: Sandbox,
) => {
  const proof = await sandbox.release(config, reviewer.operation, {
    sandbox: identity,
    acknowledgementSha256: null,
  });
  await owner.release(scope, trial, { proof, acknowledgementSha256: null });
};

/** A timed-out place child, or one from a lost lease, may still persist a create request. */
const placementMayPersist = (reviewer: Reviewer) => {
  const attempt = placementAttempts.get(reviewer.operation.scope.trial_id);
  return (
    reviewer.identity !== null ||
    Date.now() - processStartedAt < REVIEWER_PLACEMENT_WINDOW_MS ||
    (attempt !== undefined && Date.now() - attempt < REVIEWER_PLACEMENT_WINDOW_MS)
  );
};

/** Nothing was placed before the controller restarted, so release whatever carries its labels instead. */
const releaseAbsentReviewer = async (
  { owner, scope }: ReviewerCall,
  { trial, reviewer }: ReviewerTarget,
  installed: ExecutionControllerConfig,
) => {
  if (placementMayPersist(reviewer)) {
    throw new Error('Uncertain reviewer creation requires inspection of its original workspace.');
  }
  // Only this read-only probe uses the installed release; pinned releases may predate it.
  const proof = await sandbox.release(installed, reviewer.operation, {
    sandbox: reviewer.identity,
    acknowledgementSha256: null,
  });
  await owner.release(scope, trial, { proof, acknowledgementSha256: null });
  console.log(
    JSON.stringify({
      event: 'controller_reviewer_not_placed',
      code: 'CONTROLLER_REVIEWER_NOT_PLACED',
      execution_id: scope.execution_id,
      trial_id: trial,
      controller_id: scope.controller_id,
    }),
  );
};

/** `installed` is the controller's installed release; read-only cluster probes that pinned releases may predate. */
export const recoverUnstartedReviewer = async (
  call: ReviewerCall,
  target: ReviewerTarget,
  installed: ExecutionControllerConfig,
) => {
  const { config, owner, scope } = call;
  const { trial, reviewer } = target;
  if (reviewer.release_proof || !reviewer.placement_requested) {
    return;
  }
  if (reviewer.launch_requested) {
    await stopSavedReviewer(call, target);
    await owner.uncertain(scope, trial);
    throw new ApiError(
      409,
      'REVIEW_RECOVERY_REQUIRED',
      'Reviewer output is uncertain; retain its original workspace without replay.',
    );
  }
  const observed = await sandbox.observe(config, reviewer.operation);
  if (observed.state === 'absent') {
    await releaseAbsentReviewer(call, target, installed);
    return;
  }
  await owner.recordSandbox(scope, trial, observed.sandbox);
  await discardReviewerSandbox(call, target, observed.sandbox);
};

/**
 * An exhausted automatic review closes as failed, so its reviewer's output is
 * abandoned: stop the pod and delete its workspace without an acknowledgement.
 */
export const discardExhaustedReviewer = async (
  call: ReviewerCall,
  target: ReviewerTarget,
  installed: ExecutionControllerConfig,
) => {
  const { reviewer } = target;
  if (reviewer.release_proof || !reviewer.placement_requested) {
    return;
  }
  if (!reviewer.launch_requested || !reviewer.identity) {
    await recoverUnstartedReviewer(call, target, installed);
    return;
  }
  await discardReviewerSandbox(call, target, reviewer.identity);
};
