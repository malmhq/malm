import { expect, test } from 'vitest';
import { InvariantError } from './invariant-error.ts';

test('InvariantError carries a stable code, its name, message and cause', () => {
  const cause = new Error('root');
  const error = new InvariantError('broken precondition', { cause });
  expect([
    error.code,
    error.name,
    error.message,
    error.cause,
    error instanceof Error,
  ]).toStrictEqual(['INTERNAL_INVARIANT', 'InvariantError', 'broken precondition', cause, true]);
});
