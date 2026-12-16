import type { RunError } from '@malm/eval-contracts';

export const codedFailure = (
  stage: RunError['stage'],
  failure: Pick<RunError, 'code' | 'message' | 'hint'>,
): RunError => ({ ...failure, stage });
