import { expect, test } from 'vitest';
import {
  linearObservationConflict,
  linearObservationCredentialUnavailable,
} from './observation.ts';

test('Linear observation errors carry their code and message', () => {
  const conflict = linearObservationConflict('The receipt could not be published.');
  const unavailable = linearObservationCredentialUnavailable('The secret is unavailable.');
  expect([conflict.code, conflict.message]).toStrictEqual([
    'LINEAR_OBSERVATION_CONFLICT',
    'LINEAR_OBSERVATION_CONFLICT: The receipt could not be published.',
  ]);
  expect([unavailable.code, unavailable.message]).toStrictEqual([
    'LINEAR_OBSERVATION_CREDENTIAL_UNAVAILABLE',
    'LINEAR_OBSERVATION_CREDENTIAL_UNAVAILABLE: The secret is unavailable.',
  ]);
});
