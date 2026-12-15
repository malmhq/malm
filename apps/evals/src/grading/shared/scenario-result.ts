import { checkResultsSchema, type Grade } from '@malm/eval-contracts';
import type { ScenarioResult } from './types/grading-types.schema.ts';

export type { ScenarioResult } from './types/grading-types.schema.ts';

const outcomeChecker =
  (findings: Grade['checks']['findings'], reviews: NonNullable<Grade['reviews']>) =>
  (verdict: string, grade: string) =>
    findings.some((finding) => finding.verdict === verdict) ||
    reviews.some((review) => review.grade === grade);

const hasNothingToGrade = (checks: Grade['checks'], reviews: NonNullable<Grade['reviews']>) =>
  !checks.requirements.length && !checks.findings.length && !reviews.length;

/** Derive a scenario attempt's result from saved findings, without grading evidence again. */
export const scenarioResult = (
  checks: Grade['checks'],
  reviews: Grade['reviews'] = [],
): ScenarioResult => {
  if (hasNothingToGrade(checks, reviews)) {
    return 'not_graded';
  }
  const { requirements, findings } = checkResultsSchema.parse(checks);
  const has = outcomeChecker(findings, reviews);
  if (has('fail', 'failed')) {
    return 'failed';
  }
  if (has('error', 'error')) {
    return 'error';
  }
  if (
    findings.length < requirements.length ||
    reviews.some((review) => review.grade === 'pending')
  ) {
    return 'not_graded';
  }
  if (has('ungradable', 'ungradable')) {
    return 'ungradable';
  }
  return 'passed';
};

export const scenarioResultLabel: Record<ScenarioResult, string> = {
  passed: 'Passed',
  failed: 'Failed',
  ungradable: 'Ungradable',
  error: 'Error',
  not_graded: 'Not graded',
};
