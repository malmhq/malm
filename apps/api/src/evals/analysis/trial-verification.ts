import type { z } from 'zod';
import { ApiError, sameJson } from '@malm/contracts';
import {
  controllerActionClaimSchema,
  controllerSavedTrialCheckpointSchema,
  controllerTrialCheckpointSchema,
} from '@malm/eval-contracts';
import type {
  checkpointFileSchema,
  checkpointReferenceSchema,
  controllerResultEntrySchema,
} from '@malm/eval-contracts';
import { chargeOnce } from '../executions/controller/capture/transfers.ts';
import { trialCaptureKey } from '../executions/controller/capture/verify.ts';
import { controllerSavedKey } from '../results/controller-saved.ts';

export type Entry = z.infer<typeof controllerResultEntrySchema>;
export type File = z.infer<typeof checkpointFileSchema>;
export type Reference = z.infer<typeof checkpointReferenceSchema>;
export type Metadata = <S extends z.ZodType<object>>(
  ref: Reference,
  schema: S,
) => Promise<z.infer<S>>;
export type Grant = (bytes: number, operations: number) => Promise<void>;
export type Scope = { org_id: string; evaluation_id: string; execution_id: string };

type Checkpoint = z.infer<typeof controllerTrialCheckpointSchema>;
type Baseline = z.infer<typeof controllerSavedTrialCheckpointSchema>;
type Expected = { input_sha256: string; preparation_sha256: string | null } | null;

export const analysisInventoryErrorMessage = {
  invalid: 'Retained analysis attempts, pages or checkpoints do not match the finalized source.',
  noCaptured:
    'No captured attempts are available for analysis. Retain at least one captured attempt before requesting analysis.',
  tooLarge:
    'Retained analysis input exceeds 500 selected attempts or 128 MiB. No partial input is accepted.',
} as const;

export const invalid = () =>
  new ApiError({
    status: 409,
    code: 'ANALYSIS_SELECTION_INVALID',
    message: analysisInventoryErrorMessage.invalid,
  });
export const noCaptured = () =>
  new ApiError({
    status: 409,
    code: 'ANALYSIS_SELECTION_INVALID',
    message: analysisInventoryErrorMessage.noCaptured,
  });
export const tooLarge = () =>
  new ApiError({
    status: 409,
    code: 'ANALYSIS_SELECTION_TOO_LARGE',
    message: analysisInventoryErrorMessage.tooLarge,
  });

/** A finalized report renders its own HTML per attempt; the analyst never reads that copy. */
const derivedReportHtml = (file: File) =>
  /^results\/revisions\/[^/]+\/report\.html$/u.test(file.path);

const codePointOrder = (left: string, right: string) => Number(left > right) - Number(left < right);

const orderedFiles = (files: readonly File[]) =>
  files
    .filter((file) => !derivedReportHtml(file))
    .toSorted((left, right) => codePointOrder(left.path, right.path));

const scopeMismatch = (checkpoint: Checkpoint, scope: Scope) =>
  checkpoint.org_id !== scope.org_id ||
  checkpoint.evaluation_id !== scope.evaluation_id ||
  checkpoint.execution_id !== scope.execution_id;

const expectedMismatch = (checkpoint: Checkpoint, expected: Expected) =>
  expected !== null &&
  (checkpoint.input_sha256 !== expected.input_sha256 ||
    checkpoint.preparation_sha256 !== expected.preparation_sha256);

export type TrialToVerify = {
  entry: Entry;
  ref: Reference;
  scope: Scope;
  configSha256: string;
  expected: Expected;
};

const checkpointInvalid = (checkpoint: Checkpoint, trial: TrialToVerify) =>
  trial.ref.key !== trialCaptureKey(checkpoint, trial.ref.sha256) ||
  scopeMismatch(checkpoint, trial.scope) ||
  checkpoint.trial_id !== trial.entry.trial_id ||
  checkpoint.attempt !== trial.entry.attempt ||
  checkpoint.config_sha256 !== trial.configSha256 ||
  expectedMismatch(checkpoint, trial.expected) ||
  !checkpoint.redaction_checked;

const baselineGradeInvalid = (
  baseline: Baseline,
  revision: NonNullable<Entry['grading_revision']>,
) =>
  baseline.attempt.grade === null ||
  baseline.files.find((file) => file.path === baseline.attempt.grade)?.sha256 !==
    revision.grade_sha256;

const baselineInvalid = (
  baseline: Baseline,
  revision: NonNullable<Entry['grading_revision']>,
  trial: TrialToVerify & { checkpoint: Checkpoint },
) =>
  revision.checkpoint.key !==
    controllerSavedKey(revision, trial.entry, revision.checkpoint.sha256) ||
  !sameJson(baseline.source, trial.checkpoint) ||
  !sameJson(baseline.source_checkpoint, trial.ref) ||
  !sameJson(
    controllerActionClaimSchema.strip().parse(baseline),
    controllerActionClaimSchema.strip().parse(revision),
  ) ||
  baselineGradeInvalid(baseline, revision);

/** Charge every checkpoint that verifying these entries reads. */
export const chargeCheckpoints = (grant: Grant, entries: readonly Entry[]) =>
  chargeOnce(
    grant,
    entries.flatMap(({ checkpoint, grading_revision }) =>
      checkpoint ? [checkpoint, ...(grading_revision ? [grading_revision.checkpoint] : [])] : [],
    ),
  );

/**
 * Verify one acknowledged captured attempt against its source scope, configuration and the exact
 * selected input/preparation. Shared by finalized result pages and frozen ready entries so a ready
 * source cannot accept a checkpoint that a finalized report would reject.
 */
export const verifyTrial = async (
  metadata: Metadata,
  trial: TrialToVerify,
): Promise<{ checkpoint: Checkpoint; baseline: Baseline | null; files: File[] }> => {
  const checkpoint = await metadata(trial.ref, controllerTrialCheckpointSchema);
  if (checkpointInvalid(checkpoint, trial)) {
    throw invalid();
  }
  const revision = trial.entry.grading_revision;
  const baseline = revision
    ? await metadata(revision.checkpoint, controllerSavedTrialCheckpointSchema)
    : null;
  if (baseline && revision && baselineInvalid(baseline, revision, { ...trial, checkpoint })) {
    throw invalid();
  }
  return { checkpoint, baseline, files: orderedFiles(baseline?.files ?? checkpoint.files) };
};
