import { expect, test } from 'vitest';
import { apiRecoveryHint } from './api-error.ts';

test.each(['TRIAL_PLAN_SECRET_INVALID', 'TRIAL_PLAN_SECRET_MISSING'])(
  '%s points at submitting again from this machine or running on an API key',
  (code) => {
    expect(apiRecoveryHint(409, code)).toStrictEqual(
      'Submit the evaluation again from this machine, or add a model secret and run on an API key.',
    );
  },
);
