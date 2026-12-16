import { expect, test } from 'vitest';
import { ApiError, apiRecoveryHint } from './api-error.ts';

test.each(['TRIAL_PLAN_SECRET_INVALID', 'TRIAL_PLAN_SECRET_MISSING'])(
  '%s points at submitting again from this machine or running on an API key',
  (code) => {
    expect(apiRecoveryHint(409, code)).toStrictEqual(
      'Submit the evaluation again from this machine, or add a model secret and run on an API key.',
    );
  },
);

test('ApiError keeps status, code, message, hint and details', () => {
  const details = { reason: 'stale' };
  const error = new ApiError({
    status: 409,
    code: 'SECRET_CHANGED',
    message: 'Changed.',
    hint: 'Read it again.',
    details,
  });
  expect({
    status: error.status,
    code: error.code,
    message: error.message,
    hint: error.hint,
    details: error.details,
  }).toStrictEqual({
    status: 409,
    code: 'SECRET_CHANGED',
    message: 'Changed.',
    hint: 'Read it again.',
    details,
  });
});

test('ApiError falls back to the status recovery hint', () => {
  const error = new ApiError({ status: 409, code: 'SECRET_CHANGED', message: 'Changed.' });
  expect([error.hint, error.details]).toStrictEqual([
    apiRecoveryHint(409, 'SECRET_CHANGED'),
    undefined,
  ]);
});
