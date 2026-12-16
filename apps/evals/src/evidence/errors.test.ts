import { describe, expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import { evidenceErrors } from './errors.ts';

describe('evidenceErrors', () => {
  it('keeps trialOtherExecution code, stage and message stable', () => {
    const error = runErrorSchema.parse(evidenceErrors.trialOtherExecution());
    expect(error).toStrictEqual({
      code: 'EVAL_TRIAL_OTHER_EXECUTION',
      stage: 'execution',
      message:
        'The selected trial belongs to another execution. Read it using its recorded execution directory; evidence from different executions must not be combined.',
      hint: 'Preserve the saved trial evidence and correct the reported mismatch, then repeat the command.',
    });
  });
});
