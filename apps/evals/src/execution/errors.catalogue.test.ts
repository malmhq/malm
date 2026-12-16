import { describe, expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import { childFailures } from './children/errors.ts';
import { executionFailures } from './errors.catalogue.ts';
import { harborFailures } from './harbor/errors.ts';
import { reviewFailures } from './review/errors.ts';

describe('execution failure catalogue', () => {
  it('reports a coded, hinted failure for a scenario preparation input', () => {
    expect(executionFailures.preparationScriptNotFile('smoke')).toStrictEqual({
      code: 'EVAL_PREPARATION_SCRIPT_NOT_FILE',
      stage: 'task-preparation',
      message: 'Scenario smoke: preparation.script must name a regular Bash file, not a folder.',
      hint: 'Name a regular Bash file in preparation.script.',
    });
  });

  it('keeps every entry valid and every code unique', () => {
    const entries = [executionFailures, childFailures, harborFailures, reviewFailures].flatMap(
      (catalogue) =>
        Object.values(catalogue).map((entry) =>
          typeof entry === 'function' ? entry('a', 'b') : entry,
        ),
    );
    const codes = entries.map((entry) => runErrorSchema.parse(entry).code);
    expect(new Set(codes).size).toBe(codes.length);
  });
});
