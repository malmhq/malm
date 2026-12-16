import { reviewBaselineProjection } from '../judging/validate.ts';
import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import type { workerSavedCheckpointSchema } from '../rerun/checkpoint.schema.ts';
import type {
  gradeWorkRequestSchema,
  renderWorkRequestSchema,
  reviewWorkRequestSchema,
} from '../execution.schema.ts';
import type { workerGradeCheckpointSchema } from './checkpoint.schema.ts';

type GradeManifest = z.infer<typeof workerGradeCheckpointSchema>;
type SavedBaseline = z.infer<typeof workerSavedCheckpointSchema>;
type GradeRequest = z.infer<
  typeof gradeWorkRequestSchema | typeof renderWorkRequestSchema | typeof reviewWorkRequestSchema
>;

const rejectBaseline = (): never => {
  throw new InvariantError('Grading checkpoint differs from its accepted saved evidence.');
};

const sameIdentity = (manifest: GradeManifest, baseline: SavedBaseline) =>
  manifest.org_id === baseline.org_id &&
  manifest.evaluation_id === baseline.evaluation_id &&
  manifest.execution_id === baseline.execution_id &&
  manifest.config_sha256 === baseline.config_sha256 &&
  manifest.input_sha256 === baseline.input_sha256 &&
  manifest.preparation_sha256 === baseline.preparation_sha256 &&
  manifest.redaction_checked === baseline.redaction_checked &&
  isDeepStrictEqual(manifest.ephemeral_redaction_sha256, baseline.ephemeral_redaction_sha256);

const sameRequest = (manifest: GradeManifest, baseline: SavedBaseline, request: GradeRequest) =>
  isDeepStrictEqual(manifest.baseline, request.baseline) &&
  canonicalJson(toJsonValue(baseline)).hash === request.baseline.manifest_sha256 &&
  manifest.request_id === request.request_id &&
  manifest.action_revision === request.action_revision &&
  manifest.action_revision > baseline.action_revision;

const baselineSettled = (baseline: SavedBaseline) =>
  ['completed', 'failed', 'cancelled'].includes(baseline.status) &&
  !baseline.attempts.some((attempt) => ['queued', 'running'].includes(attempt.status));

const headerValid = (manifest: GradeManifest, baseline: SavedBaseline, request: GradeRequest) =>
  sameIdentity(manifest, baseline) &&
  sameRequest(manifest, baseline, request) &&
  baselineSettled(baseline) &&
  !(
    request.action === 'render' &&
    manifest.status === 'completed' &&
    manifest.result_revision !== request.request_id
  ) &&
  manifest.attempts.length === baseline.attempts.length;

/** The grade path one attempt may add, `null` when the request revises nothing for it. */
const revisedGradePath = (revision: GradeRequest['grading_revisions'][number] | undefined) =>
  revision ? `grades/${revision.trial_id}/${revision.grade_id}.json` : null;

type AttemptRevision = {
  original: SavedBaseline['attempts'][number];
  revision: GradeRequest['grading_revisions'][number] | undefined;
};

const revisionMatchesBaseline = (
  baseline: SavedBaseline,
  original: SavedBaseline['attempts'][number],
  revision: GradeRequest['grading_revisions'][number] | undefined,
) => {
  const path = revisedGradePath(revision);
  return (
    !(path && baseline.files.some((file) => file.path === path)) &&
    !(revision && revision.attempt !== original.attempt)
  );
};

const attemptKeepsEvidence = (
  manifest: GradeManifest,
  original: SavedBaseline['attempts'][number],
  revision: GradeRequest['grading_revisions'][number] | undefined,
) => {
  const current = manifest.attempts.find((attempt) => attempt.trial_id === original.trial_id);
  return (
    current !== undefined &&
    isDeepStrictEqual({ ...current, grade: original.grade }, original) &&
    !(manifest.status === 'completed' && revision && current.grade !== revisedGradePath(revision))
  );
};

const attemptAccepted = (
  manifest: GradeManifest,
  baseline: SavedBaseline,
  { original, revision }: AttemptRevision,
) =>
  revisionMatchesBaseline(baseline, original, revision) &&
  attemptKeepsEvidence(manifest, original, revision);

/** Returns the grade files the manifest adds, or undefined when an attempt differs from its baseline. */
const addedGradeFiles = (
  manifest: GradeManifest,
  baseline: SavedBaseline,
  request: GradeRequest,
): Set<string> | undefined => {
  const revisions = new Map(
    request.grading_revisions.map((revision) => [revision.trial_id, revision]),
  );
  const added = new Set<string>();
  for (const original of baseline.attempts) {
    const revision = revisions.get(original.trial_id);
    if (!attemptAccepted(manifest, baseline, { original, revision })) {
      return undefined;
    }
    const grade = manifest.attempts.find(
      (attempt) => attempt.trial_id === original.trial_id,
    )?.grade;
    const path = revisedGradePath(revision);
    if (grade !== original.grade) {
      if (!path || grade !== path) {
        return undefined;
      }
      added.add(path);
    }
    revisions.delete(original.trial_id);
  }
  return revisions.size ? undefined : added;
};

const resultRevisionSound = (manifest: GradeManifest, request: GradeRequest) =>
  manifest.result_revision === request.request_id &&
  manifest.redaction_checked &&
  manifest.status === 'completed';

/** Returns the result-revision files the manifest adds, or undefined when the revision is unsound. */
const addedReportFiles = (
  manifest: GradeManifest,
  baseline: SavedBaseline,
  request: GradeRequest,
): Set<string> | undefined => {
  const reportFiles = new Set<string>();
  if (!manifest.result_revision) {
    return reportFiles;
  }
  if (!resultRevisionSound(manifest, request)) {
    return undefined;
  }
  const prefix = `results/revisions/${manifest.result_revision}/`;
  for (const name of ['manifest.json', 'report-state.json', 'report.html', 'results.json']) {
    const path = `${prefix}${name}`;
    if (
      !manifest.files.some((file) => file.path === path) ||
      baseline.files.some((file) => file.path === path)
    ) {
      return undefined;
    }
    reportFiles.add(path);
  }
  for (const attempt of manifest.attempts) {
    const path = `${prefix}traces/${attempt.trial_id}.json`;
    if (manifest.files.some((file) => file.path === path)) {
      reportFiles.add(path);
    }
  }
  return reportFiles;
};

const fileClaimed = (
  file: GradeManifest['files'][number],
  originalFiles: Map<string, SavedBaseline['files'][number]>,
  expected: { added: Set<string>; reportFiles: Set<string> },
) => {
  const original = originalFiles.get(file.path);
  if (!original) {
    return expected.added.delete(file.path) || expected.reportFiles.delete(file.path);
  }
  originalFiles.delete(file.path);
  return isDeepStrictEqual(file, original) && !expected.added.has(file.path);
};

/** Every manifest file is either an unchanged baseline file or exactly one added grade or report file. */
const filesAccountedFor = (
  manifest: GradeManifest,
  baseline: SavedBaseline,
  expected: { added: Set<string>; reportFiles: Set<string> },
) => {
  const originalFiles = new Map(baseline.files.map((file) => [file.path, file]));
  return (
    manifest.files.every((file) => fileClaimed(file, originalFiles, expected)) &&
    !originalFiles.size &&
    !expected.added.size &&
    !expected.reportFiles.size
  );
};

export const validateGradeBaseline = (
  manifest: GradeManifest,
  baseline: SavedBaseline,
  request: GradeRequest,
): void => {
  if (request.action === 'judge') {
    const projected = reviewBaselineProjection(manifest, baseline, request);
    validateGradeBaseline(projected.manifest, baseline, projected.request);
    return;
  }
  if (!headerValid(manifest, baseline, request)) {
    rejectBaseline();
  }
  const added = addedGradeFiles(manifest, baseline, request);
  const reportFiles = added && addedReportFiles(manifest, baseline, request);
  if (!added || !reportFiles || !filesAccountedFor(manifest, baseline, { added, reportFiles })) {
    rejectBaseline();
  }
};
