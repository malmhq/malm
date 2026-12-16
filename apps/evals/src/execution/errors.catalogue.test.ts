import { describe, expect, it } from 'vitest';
import { executionFailures } from './errors.catalogue.ts';

describe('execution failure catalogue', () => {
  it('reports a coded, hinted failure for a scenario preparation input', () => {
    expect(executionFailures.preparationScriptNotFile('smoke')).toStrictEqual({
      code: 'EVAL_PREPARATION_SCRIPT_NOT_FILE',
      stage: 'task-preparation',
      message: 'Scenario smoke: preparation.script must name a regular Bash file, not a folder.',
      hint: 'Name a regular Bash file in preparation.script.',
    });
  });
});
