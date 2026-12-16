import { describe, expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import { supervisionErrors } from './errors.ts';

describe('supervisionErrors', () => {
  it.each(Object.entries(supervisionErrors))('%s is a valid coded run error', (_name, build) => {
    const error = build();
    expect(runErrorSchema.parse(error)).toStrictEqual(error);
  });

  it('keeps the controller oversize code, message and hint stable', () => {
    expect(supervisionErrors.controllerEvidenceOversized()).toStrictEqual({
      code: 'EVAL_CONTROLLER_EVIDENCE_OVERSIZED',
      stage: 'execution',
      message: 'Controller evidence is oversized.',
      hint: 'Reduce the controller output below the evidence size limit, then start a new execution.',
    });
  });
});
