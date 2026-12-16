import { describe, expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import { runtimeErrors } from './errors.ts';

describe('runtimeErrors', () => {
  it('keeps stdinOversized code, stage and message stable', () => {
    const { hint, ...error } = runErrorSchema.parse(runtimeErrors.stdinOversized('Too big.'));
    expect(hint).toBeTruthy();
    expect(error).toStrictEqual({
      code: 'EVAL_CHILD_INPUT_OVERSIZED',
      stage: 'execution',
      message: 'Too big.',
    });
  });
});
