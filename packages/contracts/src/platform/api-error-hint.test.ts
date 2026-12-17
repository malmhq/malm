import { expect, test } from 'vitest';
import { ApiError, apiRecoveryHint } from './api-error.ts';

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
