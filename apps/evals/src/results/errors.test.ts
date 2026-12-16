import { describe, expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import { resultsErrors } from './errors.ts';

describe('resultsErrors', () => {
  it('keeps noExecutionsSaved code, stage and message stable', () => {
    const { hint, ...error } = runErrorSchema.parse(resultsErrors.noExecutionsSaved('ev'));
    expect(hint).toBeTruthy();
    expect(error).toStrictEqual({
      code: 'EVAL_NO_EXECUTIONS_SAVED',
      stage: 'finalization',
      message:
        'No executions are saved for ev. Run malm eval execute --evaluation ev after preparing and authorizing the evaluation.',
    });
  });
});
