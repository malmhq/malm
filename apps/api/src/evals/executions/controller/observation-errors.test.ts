import { expect, test } from 'vitest';
import {
  linearObservationConflict,
  linearObservationCredentialUnavailable,
  linearObservationGraphql,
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
  const graphql = linearObservationGraphql('The observation does not match.');
  expect([graphql.code, graphql.message]).toStrictEqual([
    'LINEAR_OBSERVATION_GRAPHQL',
    'LINEAR_OBSERVATION_GRAPHQL: The observation does not match.',
  ]);
});
