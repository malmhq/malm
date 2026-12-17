import { expect, test } from 'vitest';
import { evalAgentSchema } from './eval-agent.schema.ts';

const goPlan = { kind: 'opencode-go-plan' };

test('an OpenCode agent on the Go plan with a Go model is accepted', () => {
  expect(
    evalAgentSchema.parse({ kind: 'opencode', model: 'opencode-go/glm-5', auth: goPlan }),
  ).toStrictEqual({ kind: 'opencode', model: 'opencode-go/glm-5', auth: goPlan });
});

test('an OpenCode agent on the Go plan with another provider model is refused', () => {
  const result = evalAgentSchema.safeParse({
    kind: 'opencode',
    model: 'deepseek/deepseek-v4-pro',
    auth: goPlan,
  });
  expect(result.error?.issues.map(({ path, message }) => ({ path, message }))).toStrictEqual([
    {
      path: ['model'],
      message: 'An OpenCode agent with auth "opencode-go-plan" must use an opencode-go/... model.',
    },
  ]);
});

test('the Go plan login is for OpenCode agents only', () => {
  expect(evalAgentSchema.safeParse({ kind: 'codex', model: 'gpt-5.5', auth: goPlan }).success).toBe(
    false,
  );
});
