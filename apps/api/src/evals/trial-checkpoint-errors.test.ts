import { expect, test } from 'vitest';
import { secretChanged, secretNotFound } from '../secrets/oauth-errors.ts';
import {
  trialCheckpointIncomplete,
  trialCheckpointScopeInvalid,
  trialCheckpointUnavailable,
} from './trial-checkpoint-errors.ts';

const shape = (error: { status: number; code: string; message: string }) => ({
  status: error.status,
  code: error.code,
  message: error.message,
});

test('trial checkpoint errors carry status 409, their code and a canonical message', () => {
  expect(shape(trialCheckpointUnavailable())).toStrictEqual({
    status: 409,
    code: 'TRIAL_CHECKPOINT_UNAVAILABLE',
    message: 'Verified trial evidence is unavailable.',
  });
  expect(shape(trialCheckpointIncomplete())).toStrictEqual({
    status: 409,
    code: 'TRIAL_CHECKPOINT_INCOMPLETE',
    message: 'Trial checkpoint evidence is incomplete.',
  });
  expect(shape(trialCheckpointScopeInvalid())).toStrictEqual({
    status: 409,
    code: 'TRIAL_CHECKPOINT_SCOPE_INVALID',
    message: 'Trial checkpoint evidence is outside the selected work.',
  });
});

test('a site can name its own cause without changing status or code', () => {
  expect(shape(trialCheckpointIncomplete('Grading is missing.'))).toStrictEqual({
    status: 409,
    code: 'TRIAL_CHECKPOINT_INCOMPLETE',
    message: 'Grading is missing.',
  });
});

test('secret errors carry their status, code and canonical message', () => {
  expect(shape(secretChanged())).toStrictEqual({
    status: 409,
    code: 'SECRET_CHANGED',
    message: 'The secret revision or authorization state changed. Read metadata before retrying.',
  });
  expect(shape(secretNotFound())).toStrictEqual({
    status: 404,
    code: 'SECRET_NOT_FOUND',
    message: 'Secret not found in this organization.',
  });
});
