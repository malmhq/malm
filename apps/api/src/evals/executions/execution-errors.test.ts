import { expect, test } from 'vitest';
import { evaluationRevisionConflict } from '../evaluation-errors.ts';
import {
  attemptNotStartable,
  executionRequestRetired,
  trialScopeStale,
} from './execution-errors.ts';

const shape = (error: { status: number; code: string; message: string }) => ({
  status: error.status,
  code: error.code,
  message: error.message,
});

test('execution errors carry status 409, their code and a canonical message', () => {
  expect(shape(trialScopeStale())).toStrictEqual({
    status: 409,
    code: 'TRIAL_SCOPE_STALE',
    message: 'Controller ownership changed.',
  });
  expect(shape(attemptNotStartable())).toStrictEqual({
    status: 409,
    code: 'ATTEMPT_NOT_STARTABLE',
    message: 'Trial cannot start under its current ownership or policy.',
  });
  expect(shape(executionRequestRetired())).toStrictEqual({
    status: 409,
    code: 'EXECUTION_REQUEST_RETIRED',
    message: 'This request is historical. Read its retained evidence.',
  });
  expect(shape(evaluationRevisionConflict())).toStrictEqual({
    status: 409,
    code: 'EVALUATION_REVISION_CONFLICT',
    message: 'Evaluation has changed.',
  });
});

test('a site can name its own cause without changing status or code', () => {
  expect(shape(attemptNotStartable('Cancellation or policy prevents this launch.'))).toStrictEqual({
    status: 409,
    code: 'ATTEMPT_NOT_STARTABLE',
    message: 'Cancellation or policy prevents this launch.',
  });
});
