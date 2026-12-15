import { dirname, posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '@malm/contracts';
import {
  judgeEvidenceManifestSchema,
  reviewAttemptSchema,
  automaticJudgmentStateSchema,
  inputPathSchema,
  type Grade,
  type TrialRecord,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import type { inventory } from './inventory.ts';
import {
  frozenCheckSchema,
  trialCheckpointIncomplete,
  trialCheckpointScopeInvalid,
} from './capture.schema.ts';

type Files = ReturnType<typeof inventory>;
type State = z.infer<typeof automaticJudgmentStateSchema>;
type Closure = {
  files: Files;
  executionId: string;
  trial: TrialRecord;
  taskId: string;
  grade: Grade | null;
  prefix: string;
  state: State;
};

const assertStateScope = ({ state, executionId, trial, taskId }: Closure) => {
  if (
    state.execution_id !== executionId ||
    state.trial_id !== trial.trial_id ||
    state.task_execution_id !== taskId ||
    state.status === 'superseded'
  ) {
    throw trialCheckpointScopeInvalid();
  }
};

const assertGradeBasis = ({ grade, taskId, state }: Closure) => {
  if (
    grade?.basis &&
    (grade.basis.task_execution_id !== taskId ||
      !isDeepStrictEqual(grade.basis.evidence, state.snapshot) ||
      !isDeepStrictEqual(grade.basis.checks, state.checks ?? null))
  ) {
    throw trialCheckpointScopeInvalid();
  }
};

const retainManifestSources = async (
  files: Files,
  snapshot: string,
  manifest: z.infer<typeof judgeEvidenceManifestSchema>,
) => {
  for (const source of manifest.sources) {
    if (source.status !== 'available') {
      continue;
    }
    inputPathSchema.parse(source.path);
    const path = posix.join(snapshot, source.path);
    if (!path.startsWith(`${snapshot}/`) || source.path.startsWith('/')) {
      throw trialCheckpointScopeInvalid();
    }
    const body = await files.required(path, source.sha256);
    if (body.length !== source.bytes) {
      throw trialCheckpointIncomplete();
    }
  }
};

const retainSnapshot = async ({ files, executionId, trial, prefix, state }: Closure) => {
  if (!state.snapshot) {
    return;
  }
  const snapshot = state.snapshot.path;
  if (
    !snapshot.startsWith(prefix) ||
    !/^[-a-f0-9]+\/evidence$/u.test(snapshot.slice(prefix.length))
  ) {
    throw trialCheckpointScopeInvalid();
  }
  const manifest = await files.json(
    `${snapshot}/manifest.json`,
    judgeEvidenceManifestSchema,
    state.snapshot.sha256,
  );
  if (manifest.execution_id !== executionId || manifest.trial_id !== trial.trial_id) {
    throw trialCheckpointScopeInvalid();
  }
  await retainManifestSources(files, snapshot, manifest);
  await files.required(`${snapshot}/timeline.jsonl`);
};

const gradeMatchesFrozen = (grade: Grade | null, frozen: z.infer<typeof frozenCheckSchema>) =>
  !grade ||
  (isDeepStrictEqual(frozen.checks, grade.checks) &&
    frozen.task_outcome === grade.basis?.task_outcome);

const retainChecks = async ({ files, taskId, grade, prefix, state }: Closure) => {
  if (!state.checks) {
    return;
  }
  if (state.checks.path !== `${prefix}executions/${taskId}/checks.json` || !state.snapshot) {
    throw trialCheckpointScopeInvalid();
  }
  const frozen = await files.json(state.checks.path, frozenCheckSchema, state.checks.sha256);
  if (
    frozen.task_execution_id !== taskId ||
    frozen.evidence_sha256 !== state.snapshot.sha256 ||
    !gradeMatchesFrozen(grade, frozen)
  ) {
    throw trialCheckpointScopeInvalid();
  }
};

const assertJudgmentsCompleted = ({ grade, state }: Closure) => {
  for (const review of grade?.reviews ?? []) {
    if (
      review.judgment &&
      !state.reviews.some(
        (entry) =>
          entry.expectation_id === review.expectation_id &&
          entry.status === 'completed' &&
          entry.path === review.judgment.path &&
          entry.attempt_id === review.judgment.attempt_id,
      )
    ) {
      throw trialCheckpointScopeInvalid();
    }
  }
};

const retainAttemptFiles = async (
  files: Files,
  path: string,
  attempt: z.infer<typeof reviewAttemptSchema>,
) => {
  const directory = dirname(path);
  await files.required(`${directory}/prompt.md`, attempt.prompt_sha256);
  await files.required(`${directory}/schema.json`, attempt.schema_sha256);
  if (attempt.raw_output !== 'raw-output.txt' || attempt.logs !== 'reviewer.log') {
    throw trialCheckpointScopeInvalid();
  }
  await files.required(`${directory}/${attempt.raw_output}`);
  await files.required(`${directory}/${attempt.logs}`);
  if ('session_usage' in attempt.usage) {
    await files.required(`${directory}/session-usage.json`);
  }
};

type StateReview = State['reviews'][number];
type Attempt = z.infer<typeof reviewAttemptSchema>;
type Accepted = Grade['reviews'][number]['judgment'] | undefined;

const acceptedJudgment = (grade: Grade | null, review: StateReview): Accepted =>
  grade?.reviews.find((item) => item.expectation_id === review.expectation_id)?.judgment;

const attemptMatchesReview = (
  { executionId, trial, taskId, prefix, state }: Closure,
  review: StateReview,
  attempt: Attempt,
) =>
  attempt.execution_id === executionId &&
  attempt.trial_id === trial.trial_id &&
  attempt.task_execution_id === taskId &&
  attempt.attempt_id === review.attempt_id &&
  attempt.expectation_id === review.expectation_id &&
  attempt.evidence_sha256 === state.snapshot?.sha256 &&
  review.path === `${prefix}${attempt.judgment_id}/attempts/${attempt.attempt_id}/attempt.json`;

const attemptMatchesAccepted = (attempt: Attempt, accepted: Accepted) =>
  !accepted ||
  (accepted.attempt_id === attempt.attempt_id && accepted.judgment_id === attempt.judgment_id);

const retainReviews = async (closure: Closure) => {
  const { files, grade, prefix, state } = closure;
  for (const review of state.reviews) {
    if (!review.path) {
      continue;
    }
    if (!review.path.startsWith(prefix)) {
      throw trialCheckpointScopeInvalid();
    }
    const accepted = acceptedJudgment(grade, review);
    const attempt = await files.json(review.path, reviewAttemptSchema, accepted?.sha256);
    if (
      !attemptMatchesReview(closure, review, attempt) ||
      !attemptMatchesAccepted(attempt, accepted)
    ) {
      throw trialCheckpointScopeInvalid();
    }
    await retainAttemptFiles(files, review.path, attempt);
  }
};

const retainReferences = async ({ files, grade, prefix }: Closure) => {
  for (const reference of [
    ...(grade?.checks.findings.flatMap((finding) => finding.evidence) ?? []),
    ...(grade?.reviews.flatMap((review) => review.evidence) ?? []),
  ]) {
    if (!reference.path.startsWith(prefix)) {
      throw trialCheckpointScopeInvalid();
    }
    await files.required(reference.path);
  }
};

const assertNoGradeBasis = (grade: Grade | null) => {
  if (grade?.basis?.evidence || grade?.basis?.checks) {
    throw trialCheckpointIncomplete();
  }
};

export const retainGrade = async (
  files: Files,
  subject: { executionId: string; trial: TrialRecord; grade: Grade | null },
) => {
  const { executionId, trial, grade } = subject;
  const taskId = trial.harbor_trial_id;
  if (!taskId) {
    if (grade?.basis?.task_execution_id) {
      throw trialCheckpointScopeInvalid();
    }
    return;
  }
  const prefix = `judgments/${trial.trial_id}/`;
  const statePath = `${prefix}executions/${taskId}/state.json`;
  const stateBody = await files.add(statePath, undefined, true);
  if (!stateBody) {
    assertNoGradeBasis(grade);
    return;
  }
  const state = await files.json(statePath, automaticJudgmentStateSchema);
  const closure: Closure = { files, executionId, trial, taskId, grade, prefix, state };
  assertStateScope(closure);
  assertGradeBasis(closure);
  await retainSnapshot(closure);
  await retainChecks(closure);
  assertJudgmentsCompleted(closure);
  await retainReviews(closure);
  await retainReferences(closure);
  return { path: statePath, sha256: sha256(stateBody) };
};
