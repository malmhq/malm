import type { EvalRequirement } from '@malm/eval-contracts';

/**
 * A scenario that declares only expectations has no requirements, while its
 * frozen grade always carries an empty list. Both sides compare as arrays.
 */
export const configuredRequirements = (
  scenario: { requirements?: EvalRequirement[] | undefined } | undefined,
): EvalRequirement[] => scenario?.requirements ?? [];
