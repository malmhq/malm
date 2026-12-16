import { describe, expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import { gradingErrors } from './errors.ts';

describe('gradingErrors', () => {
  it('keeps savedTrialNotRecorded code, stage and message stable', () => {
    const { hint, ...error } = runErrorSchema.parse(gradingErrors.savedTrialNotRecorded('t1'));
    expect(hint).toBeTruthy();
    expect(error).toStrictEqual({
      code: 'EVAL_SAVED_TRIAL_NOT_RECORDED',
      stage: 'execution',
      message:
        'Trial t1 is not recorded in this execution. Select a trial from the saved results before regrading.',
    });
  });
});
