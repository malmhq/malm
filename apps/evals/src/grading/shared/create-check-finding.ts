import type { CheckFinding } from '@malm/eval-contracts';
import type { Comparison } from './types/grading-types.schema.ts';

export type { Comparison } from './types/grading-types.schema.ts';

/** Field comparisons contribute to one requirement finding, not several scoring points. */
export const createCheckFinding = (
  requirementId: string,
  observation: CheckFinding['observation'],
  comparisons: Comparison[],
): CheckFinding => {
  const has = (verdict: Comparison['verdict']) =>
    comparisons.some((item) => item.verdict === verdict);
  const unfailed = has('ungradable') || comparisons.length === 0 ? 'ungradable' : 'pass';
  const verdict = has('fail') ? 'fail' : unfailed;
  const evidence = comparisons
    .flatMap((item) => item.evidence)
    .filter(
      (reference, index, references) =>
        references.findIndex(
          (candidate) =>
            candidate.path === reference.path &&
            candidate.pointer === reference.pointer &&
            candidate.line === reference.line,
        ) === index,
    );
  return {
    requirement_id: requirementId,
    verdict,
    observation,
    explanation:
      comparisons.map((item) => item.explanation).join(' ') ||
      'No supported expectations were available.',
    evidence,
  };
};
