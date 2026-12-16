import { describe, expect, it } from 'vitest';
import { InvariantError } from './invariant-error.ts';

describe('InvariantError', () => {
  it('is an Error with a stable code and name', () => {
    const error = new InvariantError('caller broke it');
    expect(error).toBeInstanceOf(Error);
    expect({ code: error.code, name: error.name, message: error.message }).toStrictEqual({
      code: 'INTERNAL_INVARIANT',
      name: 'InvariantError',
      message: 'caller broke it',
    });
  });
});
