import type { z } from 'zod';
import type { gradeSchema } from './grade.schema.ts';
import type { workerCheckpointSchema } from '../platform/checkpoint.schema.ts';

type Grade = z.infer<typeof gradeSchema>;

const hasCompleteBasis = (grade: Grade): boolean =>
  grade.basis?.task_outcome === 'completed' &&
  Boolean(grade.basis.task_execution_id) &&
  Boolean(grade.basis.evidence) &&
  Boolean(grade.basis.checks);

const hasCompleteResults = (grade: Grade): boolean =>
  grade.checks.findings.length === grade.checks.requirements.length &&
  grade.checks.findings.every((finding) => ['pass', 'fail'].includes(finding.verdict)) &&
  grade.reviews.every(
    (review) => ['passed', 'failed'].includes(review.grade) && review.judgment !== null,
  ) &&
  Boolean(grade.checks.requirements.length || grade.reviews.length);

/** Completion describes execution; a verdict also requires complete retained grading. */
export const trialGradeVerdict = (
  attempt: Pick<z.infer<typeof workerCheckpointSchema>['attempts'][number], 'status' | 'recovery'>,
  grade: Grade | null,
): 'passed' | 'failed' | 'incomplete' => {
  if (
    attempt.status !== 'completed' ||
    attempt.recovery.status !== 'complete' ||
    !grade ||
    !hasCompleteBasis(grade) ||
    !hasCompleteResults(grade)
  ) {
    return 'incomplete';
  }
  return grade.checks.findings.some((finding) => finding.verdict === 'fail') ||
    grade.reviews.some((review) => review.grade === 'failed')
    ? 'failed'
    : 'passed';
};
