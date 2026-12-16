import { expect, test } from 'vitest';
import { ControllerOperationError } from '../controller/diagnostics.ts';
import { proves } from './status-attempts.ts';

test('an invalid sandbox record proves nothing', () => {
  expect(
    proves(() => {
      throw new ControllerOperationError('SANDBOX_RECORD_INVALID', 'invalid');
    }),
  ).toBe(false);
});

test('an unexpected failure while checking a record surfaces', () => {
  const failure = new TypeError('bug');
  expect(() =>
    proves(() => {
      throw failure;
    }),
  ).toThrow(failure);
});
