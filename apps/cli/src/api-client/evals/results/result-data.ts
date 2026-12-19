import {
  isControlCheckpoint,
  type controllerExecutionCheckpointSchema,
  type executionSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { accountArguments } from '../../account.ts';
import { apiClientError } from '../../client.ts';
import { jsonHash } from '../setup/definition.ts';
import { unchanged, type loadEvidence } from './context.ts';
import { readControllerResultPage } from './controller.ts';
import { readNativeTrials } from './native-trials.ts';

type Evidence = Awaited<ReturnType<typeof loadEvidence>>;
type ControllerManifest = z.infer<typeof controllerExecutionCheckpointSchema>;
type Verdict = 'passed' | 'failed' | 'incomplete';

/** Optional caller scope for reading results: an outer signal and the action it expects. */
export type ResultRead = {
  signal?: AbortSignal;
  expectedAction?: Pick<
    z.infer<typeof executionSchema>['work_request'],
    'request_id' | 'action_revision'
  >;
};

const reviewPreview = (context: Evidence, trialId: string) => ({
  message:
    'Independent reviews are incomplete. Preview recovery using this trial’s saved evidence.',
  next_action: {
    argv: [
      'malm',
      ...accountArguments(context.account),
      'execution',
      'review',
      '--evaluation',
      context.execution.evaluation_id,
      '--execution',
      context.execution.id,
      '--trial',
      trialId,
      '--dry-run',
    ],
    cwd: process.cwd(),
  },
});

/** Name the first indexed trial whose final verdict is still incomplete; stop at the first match. */
const firstIncompleteTrial = async (
  context: Evidence,
  manifest: ControllerManifest,
  signal: AbortSignal,
) => {
  const baseline = jsonHash(manifest);
  let reference = manifest.result_pages;
  let entries = 0;
  while (reference) {
    const page = await readControllerResultPage({ context, manifest, reference, baseline, signal });
    entries += page.entries.length;
    if (entries > manifest.result_entries) {
      throw apiClientError(
        'RESULT_SCOPE_INVALID',
        'The parent result page differs from its frozen checkpoint.',
      );
    }
    const entry = page.entries.find(
      (item) =>
        (item.grading_revision?.verdict ?? item.grading?.verdict ?? 'incomplete') ===
          'incomplete' &&
        // Only a trial with independent reviews can be recovered by `malm execution review`.
        Boolean(
          context.execution.config_snapshot.scenarios.find(
            (scenario) => scenario.id === item.scenario_id,
          )?.expectations?.length,
        ),
    );
    if (entry) {
      return entry.trial_id;
    }
    reference = page.next;
  }
  return undefined;
};

/** The controller-recorded launch causes for failed or incomplete trials, when any exist. */
const failureCauses = (execution: z.infer<typeof executionSchema>) =>
  execution.status_detail?.trial_failures.length
    ? execution.status_detail.trial_failures
    : undefined;

const preparationFailure = (execution: z.infer<typeof executionSchema>) =>
  execution.status_detail?.preparation_failure ?? undefined;

const failureFields = (execution: z.infer<typeof executionSchema>) => ({
  ...(failureCauses(execution) ? { trial_failures: failureCauses(execution) } : {}),
  ...(preparationFailure(execution) ? { preparation_failure: preparationFailure(execution) } : {}),
});

const resultHeader = (context: Evidence) => ({
  evaluation_id: context.execution.evaluation_id,
  execution_id: context.execution.id,
  current_request_id: context.execution.work_request.request_id,
  action_revision: context.execution.work_request.action_revision,
  status: context.execution.status,
  checkpoint_sha256: context.hash,
});

const resultSource = (context: Evidence) =>
  context.source ? { result_source: context.source } : {};

export const verdictExitCode = (check: boolean | undefined, verdict: Verdict) => {
  if (!check) {
    return 0;
  }
  return verdict === 'passed' ? 0 : verdict === 'failed' ? 2 : 3;
};

export const assertExpectedAction = (
  execution: Evidence['execution'],
  expectedAction: ResultRead['expectedAction'],
) => {
  if (
    expectedAction &&
    (execution.work_request.request_id !== expectedAction.request_id ||
      execution.work_request.action_revision !== expectedAction.action_revision)
  ) {
    throw apiClientError(
      'RESULT_CHANGED',
      'The action changed while reading its results. Watch the new action explicitly; no execution was retried.',
    );
  }
};

const controllerVerdict = (
  context: Evidence,
  manifest: ControllerManifest,
  grading: { failed: number; incomplete: number },
): Verdict => {
  // A failed trial wins over incomplete, like the server verdict in `execution show`.
  if (grading.failed) {
    return 'failed';
  }
  if (
    !context.current ||
    context.execution.status !== 'completed' ||
    manifest.status !== 'completed' ||
    grading.incomplete
  ) {
    return 'incomplete';
  }
  return 'passed';
};

const settledExecuteAction = (context: Evidence) =>
  context.current &&
  context.execution.status === 'completed' &&
  context.execution.work_request.action === 'execute';

const reviewableCheckpoint = (manifest: ControllerManifest) =>
  manifest.status === 'completed' &&
  manifest.redaction_checked &&
  manifest.grading?.incomplete &&
  manifest.progress.completed === manifest.progress.total;

/** Only a settled, fully captured execution with a frozen selection gets a review hint. */
const reviewRecoverable = (context: Evidence, manifest: ControllerManifest) =>
  settledExecuteAction(context) &&
  reviewableCheckpoint(manifest) &&
  context.execution.selection_manifest;

export const controllerResults = async (
  context: Evidence,
  manifest: ControllerManifest,
  deadline: AbortSignal,
) => {
  const { execution } = context;
  const grading = manifest.grading ?? {
    total: manifest.progress.total,
    passed: 0,
    failed: 0,
    incomplete: manifest.progress.total,
  };
  const verdict = controllerVerdict(context, manifest, grading);
  let reviewTrial: string | undefined;
  if (reviewRecoverable(context, manifest)) {
    reviewTrial = await firstIncompleteTrial(context, manifest, deadline);
  }
  await unchanged(context, deadline);
  return {
    ...resultHeader(context),
    evidence: 'available',
    verdict,
    grading,
    ...failureFields(execution),
    ...(reviewTrial ? reviewPreview(context, reviewTrial) : {}),
    ...resultSource(context),
    trial_index: { entries: manifest.result_entries, page_size: 100 },
  };
};

const nativeCheckpointSettled = (
  context: Evidence,
  manifest: Exclude<Evidence['manifest'], ControllerManifest>,
) =>
  context.current && context.execution.status === 'completed' && manifest?.status === 'completed';

/** A control checkpoint or missing evidence holds no native trials to verify. */
const readManifestTrials = async (
  context: Evidence,
  manifest: Exclude<Evidence['manifest'], ControllerManifest>,
  deadline: AbortSignal,
) =>
  manifest && !isControlCheckpoint(manifest)
    ? await readNativeTrials({ context, manifest, signal: deadline })
    : { trials: [], pendingReviewTrial: undefined, complete: true };

const trialsVerdict = (complete: boolean, trials: { failed: boolean }[]): Verdict => {
  if (trials.some((trial) => trial.failed)) {
    return 'failed';
  }
  return complete ? 'passed' : 'incomplete';
};

export const nativeResults = async (
  context: Evidence,
  manifest: Exclude<Evidence['manifest'], ControllerManifest>,
  deadline: AbortSignal,
) => {
  const { execution } = context;
  const settled = nativeCheckpointSettled(context, manifest);
  const native = await readManifestTrials(context, manifest, deadline);
  const verdict = trialsVerdict(settled && native.complete, native.trials);
  return {
    ...resultHeader(context),
    evidence: manifest ? 'available' : 'unavailable',
    ...resultSource(context),
    verdict,
    ...(native.pendingReviewTrial ? reviewPreview(context, native.pendingReviewTrial) : {}),
    ...failureFields(execution),
    trials: native.trials,
    ...(execution.observation ? { observation: execution.observation } : {}),
  };
};
