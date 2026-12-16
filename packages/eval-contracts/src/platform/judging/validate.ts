import type { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import type { reviewWorkRequestSchema } from '../execution.schema.ts';
import type { workerGradeCheckpointSchema } from '../grading/checkpoint.schema.ts';
import type { workerSavedCheckpointSchema } from '../rerun/checkpoint.schema.ts';
import { resourceIdSchema } from '@malm/contracts';

type GradeManifest = z.infer<typeof workerGradeCheckpointSchema>;
type SavedBaseline = z.infer<typeof workerSavedCheckpointSchema>;
type ReviewRequest = z.infer<typeof reviewWorkRequestSchema>;
type Attempt = GradeManifest['attempts'][number];
type Revision = ReviewRequest['grading_revisions'][number];

type Projection = {
  manifest: GradeManifest;
  baseline: SavedBaseline;
  request: ReviewRequest;
  revisions: Map<string, Revision>;
  original: Map<string, SavedBaseline['files'][number]>;
  statePaths: Set<string>;
};

const reviewArtifactNames = new Set([
  'attempt.json',
  'prompt.md',
  'schema.json',
  'raw-output.txt',
  'reviewer.log',
  'session-usage.json',
]);

const invalid = () => new Error('Judging checkpoint differs from its pinned task evidence.');

const isStateFile = (parts: string[]): boolean => parts.length === 5 && parts[4] === 'state.json';

const isRevisionFile = (parts: string[]): boolean =>
  parts.length === 6 &&
  parts[4] === 'revisions' &&
  resourceIdSchema.safeParse(parts[5]?.replace(/\.json$/u, '')).success &&
  parts[5]?.endsWith('.json') === true;

const isSourceStatePath = (parts: string[], trialId: string): boolean => {
  if (
    parts[0] !== 'judgments' ||
    parts[1] !== trialId ||
    parts[2] !== 'executions' ||
    !resourceIdSchema.safeParse(parts[3]).success
  ) {
    return false;
  }
  return isStateFile(parts) || isRevisionFile(parts);
};

const isReviewArtifactPath = (parts: string[], revisions: Map<string, Revision>): boolean =>
  parts.length === 6 &&
  revisions.has(parts[1] ?? '') &&
  resourceIdSchema.safeParse(parts[2]).success &&
  parts[3] === 'attempts' &&
  resourceIdSchema.safeParse(parts[4]).success &&
  reviewArtifactNames.has(parts[5] ?? '');

const revisionStatePath = (revision: Revision, attempt: Attempt, p: Projection): string => {
  if (p.original.get(revision.source_state.path)?.sha256 !== revision.source_state.sha256) {
    throw invalid();
  }
  const parts = revision.source_state.path.split('/');
  if (!isSourceStatePath(parts, attempt.trial_id)) {
    throw invalid();
  }
  const path = `${parts.slice(0, 4).join('/')}/revisions/${p.request.request_id}.json`;
  p.statePaths.add(path);
  if (p.original.has(path)) {
    throw invalid();
  }
  return path;
};

const assertStateWritten = (attempt: Attempt, path: string, p: Projection): void => {
  if (p.manifest.status === 'completed' && attempt.judge_state?.path !== path) {
    throw invalid();
  }
  if (
    attempt.judge_state?.path === path &&
    !p.manifest.files.some(
      (file) => file.path === path && file.sha256 === attempt.judge_state?.sha256,
    )
  ) {
    throw invalid();
  }
};

const assertStateUnchanged = (attempt: Attempt, before: Attempt, path: string): void => {
  if (
    attempt.judge_state?.path !== path &&
    !isDeepStrictEqual(attempt.judge_state, before.judge_state)
  ) {
    throw invalid();
  }
};

const projectAttempt = (attempt: Attempt, p: Projection): Attempt => {
  const before = p.baseline.attempts.find((entry) => entry.trial_id === attempt.trial_id);
  const revision = p.revisions.get(attempt.trial_id);
  if (!before) {
    throw invalid();
  }
  if (!revision) {
    return attempt;
  }
  const path = revisionStatePath(revision, attempt, p);
  assertStateWritten(attempt, path, p);
  assertStateUnchanged(attempt, before, path);
  const restored = { ...attempt };
  if (before.judge_state) {
    restored.judge_state = before.judge_state;
  } else {
    delete restored.judge_state;
  }
  return restored;
};

const keepFile = (file: GradeManifest['files'][number], p: Projection): boolean => {
  if (p.original.has(file.path)) {
    return true;
  }
  if (p.statePaths.has(file.path)) {
    return false;
  }
  const parts = file.path.split('/');
  if (parts[0] !== 'judgments') {
    return true;
  }
  if (!isReviewArtifactPath(parts, p.revisions)) {
    throw invalid();
  }
  return false;
};

/** Validate judging-only additions, then reuse the ordinary immutable grading checks. */
export const reviewBaselineProjection = (
  manifest: GradeManifest,
  baseline: SavedBaseline,
  request: ReviewRequest,
) => {
  const projection: Projection = {
    manifest,
    baseline,
    request,
    revisions: new Map(request.grading_revisions.map((revision) => [revision.trial_id, revision])),
    original: new Map(baseline.files.map((file) => [file.path, file])),
    statePaths: new Set<string>(),
  };
  const attempts = manifest.attempts.map((attempt) => projectAttempt(attempt, projection));
  const files = manifest.files.filter((file) => keepFile(file, projection));
  return {
    manifest: { ...manifest, attempts, files },
    request: {
      ...request,
      action: 'grade' as const,
      grading_revisions: request.grading_revisions.map((revision) => ({
        trial_id: revision.trial_id,
        attempt: revision.attempt,
        grade_id: revision.grade_id,
        created_at: revision.created_at,
      })),
    },
  };
};
