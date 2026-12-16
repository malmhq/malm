import { describe, expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import { agentsErrors } from './errors.ts';

describe('agentsErrors', () => {
  it('keeps pluginFormatUnsupported code, stage and message stable', () => {
    const error = runErrorSchema.parse(
      agentsErrors.pluginFormatUnsupported('codex', 'claude-plugin'),
    );
    expect(error).toStrictEqual({
      code: 'EVAL_PLUGIN_FORMAT_UNSUPPORTED',
      stage: 'execution',
      message:
        'codex cannot natively load claude-plugin plugins in this evaluator. Select a compatible agent or its native package format; no components were converted or omitted.',
      hint: 'Correct the agent configuration in eval.json, then retry.',
    });
  });
});
