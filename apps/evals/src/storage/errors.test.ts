import { describe, expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import { storageErrors } from './errors.ts';

describe('storageErrors', () => {
  it('keeps executionActive code, stage and message stable', () => {
    const error = runErrorSchema.parse(storageErrors.executionActive('/x/lock'));
    expect(error).toStrictEqual({
      code: 'EVAL_EXECUTION_ACTIVE',
      stage: 'execution',
      message:
        'This execution is already active. If its process was interrupted, verify it has stopped before removing /x/lock.',
      hint: 'Preserve the saved execution records and correct the reported storage condition, then retry.',
    });
  });
});
