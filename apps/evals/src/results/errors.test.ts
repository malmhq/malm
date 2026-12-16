import { describe, expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import { resultsErrors } from './errors.ts';

describe('resultsErrors', () => {
  it('keeps noExecutionsSaved code, stage and message stable', () => {
    const error = runErrorSchema.parse(resultsErrors.noExecutionsSaved('ev'));
    expect(error).toStrictEqual({
      code: 'EVAL_NO_EXECUTIONS_SAVED',
      stage: 'finalization',
      message:
        'No executions are saved for ev. Run malm eval execute --evaluation ev after preparing and authorizing the evaluation.',
      hint: 'Preserve the saved execution records and correct the reported input, then repeat the command.',
    });
  });

  it('tells the user to rerun the analysis when the analyst output is invalid', () => {
    expect(resultsErrors.findingUnknownTrial().hint).toBe(
      'The analyst output failed validation; the saved evidence is intact. Rerun the analysis to get a corrected report.',
    );
  });
});
