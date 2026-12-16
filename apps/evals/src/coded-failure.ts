import type { FailureDetail } from './execution/errors.ts';

export const codedFailure = (
  stage: FailureDetail['stage'],
  failure: Pick<FailureDetail, 'code' | 'message' | 'hint'>,
): FailureDetail => ({ ...failure, stage });
