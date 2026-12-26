import { expect, test } from 'vitest';
import { evalAgentSchema } from './eval-agent.schema.ts';

const goPlan = { kind: 'opencode-go-plan' };

test('an OpenCode agent on the Go plan with a Go model is accepted', () => {
  expect(
    evalAgentSchema.parse({
      harness: 'opencode',
      model: 'zai/glm-5',
      host: 'opencode-go',
      auth: goPlan,
    }),
  ).toStrictEqual({ harness: 'opencode', model: 'zai/glm-5', host: 'opencode-go', auth: goPlan });
});

test('the Go plan login is for OpenCode agents only', () => {
  expect(
    evalAgentSchema.safeParse({ harness: 'codex', model: 'openai/gpt-5.5', auth: goPlan }).success,
  ).toBe(false);
});
