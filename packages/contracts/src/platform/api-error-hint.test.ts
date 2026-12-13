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

test('TRIAL_PLAN_SECRET_READ_FAILED is a server-side read failure, not a reconnect', () => {
  expect(apiRecoveryHint(409, 'TRIAL_PLAN_SECRET_READ_FAILED')).toStrictEqual(
    'Retry the attempt. If it repeats, check that the local Malm server and its cluster are healthy.',
  );
});
