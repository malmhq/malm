import type { z } from 'zod';
import {
  savedCheckpointLimits,
  resultCaptureManifestSchema,
  isControlCheckpoint,
} from '@malm/eval-contracts';
import { loadAccount } from '../../account.ts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import type { executionIdSchema } from '../execution/execution.schema.ts';
import { readExecution } from '../execution/access.ts';
import { jsonHash, sealedConfigHash } from '../setup/definition.ts';
import { ApiHttpError, apiClientError, requestApiJson } from '../../client.ts';

type Manifest = z.infer<typeof resultCaptureManifestSchema>;
type Execution = Awaited<ReturnType<typeof readExecution>>;
type Attempt = { trial_id: string; attempt: number };
type GradeManifest = Extract<Manifest, { kind: 'grade' }>;
type RerunManifest = Extract<Manifest, { kind: 'rerun' }>;
type ControllerManifest = Extract<Manifest, { protocol: 'controller_execution_checkpoint_v1' }>;
type AttemptManifest = Exclude<Manifest, { protocol: 'controller_execution_checkpoint_v1' }>;

/** What the retained checkpoint is to the selected execution, derived once and checked below. */
interface EvidenceState {
  execution: Execution;
  baseline: string | undefined;
  hash: string | null;
  current: boolean;
  previous: boolean;
  parent: boolean;
  reportRevision: string | undefined;
}

interface CheckpointRead {
  signal: AbortSignal;
  baseline?: string | undefined;
}

const checkpoint = async (
  account: Awaited<ReturnType<typeof loadAccount>>,
  root: string,
  { signal, baseline }: CheckpointRead,
) =>
  requestApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: `${root}/checkpoint${baseline ? `?baseline=${baseline}` : ''}`,
    },
    resultCaptureManifestSchema,
    {
      maxBytes: savedCheckpointLimits.metadata,
      timeoutMs: null,
      signal,
    },
  );

const readManifest = async (
  account: Awaited<ReturnType<typeof loadAccount>>,
  root: string,
  read: CheckpointRead,
): Promise<Manifest | null> => {
  try {
    return await checkpoint(account, root, read);
  } catch (error) {
    if (error instanceof ApiHttpError && error.status === 404) {
      return null;
    }
    throw error;
  }
};

const isControllerManifest = (manifest: Manifest): manifest is ControllerManifest =>
  'protocol' in manifest && manifest.protocol === 'controller_execution_checkpoint_v1';

const isGradeManifest = (manifest: Manifest): manifest is GradeManifest =>
  'kind' in manifest && manifest.kind === 'grade';

const isRerunManifest = (manifest: Manifest): manifest is RerunManifest =>
  'kind' in manifest && manifest.kind === 'rerun';

type WorkRequest = Execution['work_request'];
type GradingRequest = Extract<WorkRequest, { action: 'grade' | 'render' | 'judge' }>;

const isGradingRequest = (request: WorkRequest): request is GradingRequest =>
  request.action === 'grade' || request.action === 'render' || request.action === 'judge';

const coversAttempts = (attempts: Attempt[], wanted: Attempt[]) =>
  wanted.every((revision) =>
    attempts.some(
      (attempt) => attempt.trial_id === revision.trial_id && attempt.attempt === revision.attempt,
    ),
  );

const reportRevisionOf = (manifest: Manifest) => {
  if (isControllerManifest(manifest)) {
    return manifest.request_id;
  }
  return isGradeManifest(manifest) ? manifest.result_revision : undefined;
};

const isCurrent = (manifest: Manifest, execution: Execution) =>
  'protocol' in manifest &&
  manifest.request_id === execution.work_request.request_id &&
  manifest.action_revision === execution.work_request.action_revision;

const isPrevious = (manifest: Manifest, execution: Execution, hash: string | null) =>
  execution.work_request.action !== 'execute' &&
  !isControlCheckpoint(manifest) &&
  ['completed', 'failed', 'cancelled'].includes(manifest.status) &&
  hash === execution.work_request.baseline.manifest_sha256 &&
  manifest.action_revision < execution.work_request.action_revision &&
  'protocol' in manifest;

const evidenceState = (
  manifest: Manifest | null,
  execution: Execution,
  baseline: string | undefined,
): EvidenceState => {
  const hash = manifest ? jsonHash(manifest) : null;
  return {
    execution,
    baseline,
    hash,
    current: manifest ? isCurrent(manifest, execution) : false,
    previous: manifest ? isPrevious(manifest, execution, hash) : false,
    parent: manifest ? isControllerManifest(manifest) : false,
    reportRevision: manifest ? reportRevisionOf(manifest) : undefined,
  };
};

const identityMismatch = (manifest: Manifest, execution: Execution) =>
  manifest.org_id !== execution.org_id ||
  manifest.evaluation_id !== execution.evaluation_id ||
  manifest.execution_id !== execution.id;

const staleRevision = (manifest: Manifest, state: EvidenceState) =>
  !state.current &&
  !state.previous &&
  !(
    state.baseline === state.hash &&
    manifest.action_revision < state.execution.work_request.action_revision
  );

const reportFilesMissing = (manifest: GradeManifest, reportRevision: string) =>
  ['manifest.json', 'report-state.json', 'report.html', 'results.json'].some(
    (name) =>
      !manifest.files.some((file) => file.path === `results/revisions/${reportRevision}/${name}`),
  );

const gradeReportInvalid = (manifest: Manifest, reportRevision: string | undefined) => {
  if (!isGradeManifest(manifest) || !reportRevision) {
    return false;
  }
  return (
    reportRevision !== manifest.request_id ||
    !manifest.redaction_checked ||
    manifest.status !== 'completed' ||
    reportFilesMissing(manifest, reportRevision)
  );
};

const currentGradeInvalid = (manifest: GradeManifest, request: WorkRequest) =>
  !isGradingRequest(request) ||
  jsonHash(manifest.baseline) !== jsonHash(request.baseline) ||
  !coversAttempts(manifest.attempts, request.grading_revisions);

const gradeInvalid = (manifest: Manifest, state: EvidenceState) =>
  gradeReportInvalid(manifest, state.reportRevision) ||
  (state.current &&
    isGradeManifest(manifest) &&
    currentGradeInvalid(manifest, state.execution.work_request));

const currentRerunInvalid = (manifest: RerunManifest, execution: Execution) =>
  execution.work_request.action !== 'rerun' ||
  jsonHash(manifest.baseline) !== jsonHash(execution.work_request.baseline) ||
  manifest.task_checkpoint.attempts.length !== execution.work_request.rerun_trials.length ||
  !coversAttempts(manifest.task_checkpoint.attempts, execution.work_request.rerun_trials);

const wrongKind = (manifest: Manifest, state: EvidenceState) => {
  if (!state.current || state.parent) {
    return false;
  }
  const { action } = state.execution.work_request;
  return (
    (isGradingRequest(state.execution.work_request) && !isGradeManifest(manifest)) ||
    (action === 'rerun' && !isRerunManifest(manifest))
  );
};

const currentRerunOrRenderInvalid = (manifest: Manifest, state: EvidenceState) => {
  if (!state.current) {
    return false;
  }
  const { execution } = state;
  return (
    (isRerunManifest(manifest) && currentRerunInvalid(manifest, execution)) ||
    (execution.work_request.action === 'render' &&
      manifest.status === 'completed' &&
      state.reportRevision !== execution.work_request.request_id)
  );
};

const snapshotMismatch = (manifest: Manifest, execution: Execution) =>
  manifest.config_sha256 !== sealedConfigHash(execution) ||
  manifest.input_sha256 !== execution.input_manifest.sha256;

const controllerSelectionMismatch = (manifest: ControllerManifest, execution: Execution) =>
  !execution.selection_manifest ||
  manifest.selection_sha256 !== execution.selection_manifest.sha256 ||
  manifest.progress.total !== execution.selection_manifest.count;

const attemptMatches = (attempt: Attempt, trial: Attempt, replaced: boolean) =>
  attempt.trial_id === trial.trial_id &&
  (replaced ? attempt.attempt < trial.attempt : attempt.attempt === trial.attempt);

const attemptSelectionMismatch = (manifest: AttemptManifest, state: EvidenceState) => {
  const { execution } = state;
  const request = execution.work_request;
  const replaced = (trial: Attempt) =>
    state.previous &&
    request.action === 'rerun' &&
    request.rerun_trials.some((selected) => selected.trial_id === trial.trial_id);
  return (
    manifest.attempts.length !== execution.selected_trials.length ||
    execution.selected_trials.some(
      (trial) =>
        !manifest.attempts.some((attempt) => attemptMatches(attempt, trial, replaced(trial))),
    )
  );
};

const selectionMismatch = (manifest: Manifest, state: EvidenceState) =>
  isControllerManifest(manifest)
    ? controllerSelectionMismatch(manifest, state.execution)
    : attemptSelectionMismatch(manifest, state);

const outOfScope = (manifest: Manifest, state: EvidenceState) =>
  identityMismatch(manifest, state.execution) ||
  staleRevision(manifest, state) ||
  gradeInvalid(manifest, state) ||
  wrongKind(manifest, state) ||
  currentRerunOrRenderInvalid(manifest, state) ||
  snapshotMismatch(manifest, state.execution) ||
  selectionMismatch(manifest, state);

const evidenceSource = (manifest: Manifest | null, state: EvidenceState) =>
  manifest && (state.previous || isGradeManifest(manifest) || isRerunManifest(manifest))
    ? {
        request_id: manifest.request_id,
        action_revision: manifest.action_revision,
        current: state.current,
        report_revision: state.reportRevision ?? null,
      }
    : null;

export const loadEvidence = async (
  options: z.infer<typeof accountOptionsSchema>,
  ids: z.infer<typeof executionIdSchema> & { evaluation?: string; baseline?: string | undefined },
  signal: AbortSignal,
) => {
  const account = await loadAccount(options, signal);
  const execution = await readExecution(account, ids, signal);
  const root = `/v1/orgs/${account.identity.organization.id}/executions/${ids.execution}`;
  const manifest = await readManifest(account, root, { signal, baseline: ids.baseline });
  const state = evidenceState(manifest, execution, ids.baseline);
  if (manifest && outOfScope(manifest, state)) {
    throw apiClientError(
      'RESULT_SCOPE_INVALID',
      'Retained evidence differs from this execution and its selected attempts.',
    );
  }
  return {
    account,
    execution,
    root,
    manifest,
    hash: state.hash,
    current: state.current,
    source: evidenceSource(manifest, state),
    baseline: ids.baseline,
  };
};
export const unchanged = async (
  context: Awaited<ReturnType<typeof loadEvidence>>,
  signal: AbortSignal,
) => {
  const hash = jsonHash(
    await checkpoint(context.account, context.root, { signal, baseline: context.baseline }),
  );
  const execution = await readExecution(
    context.account,
    { execution: context.execution.id },
    signal,
  );
  if (
    hash !== context.hash ||
    execution.work_request.request_id !== context.execution.work_request.request_id ||
    execution.work_request.action_revision !== context.execution.work_request.action_revision
  ) {
    throw apiClientError(
      'RESULT_CHANGED',
      'The current action or evidence checkpoint changed. Retry the read or use a fresh download directory.',
    );
  }
};
