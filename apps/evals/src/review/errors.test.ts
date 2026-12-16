import { describe, expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import { reviewErrors } from './errors.ts';

describe('reviewErrors', () => {
  it('keeps noUnresolvedReviews code, stage and message stable', () => {
    const { hint, ...error } = runErrorSchema.parse(reviewErrors.noUnresolvedReviews());
    expect(hint).toBeTruthy();
    expect(error).toStrictEqual({
      code: 'EVAL_NO_UNRESOLVED_REVIEWS',
      stage: 'execution',
      message: 'The selected trial has no unresolved independent reviews.',
    });
  });
});
