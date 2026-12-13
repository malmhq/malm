import { expect, test } from 'vitest';
import { runtimeEnvironment } from './assignment.ts';

/** One provider attempt: its credential name, agent variable and placeholder nonce. */
const plan = (deliveredModelKey?: string) => ({
  first: {
    targets: { environment: {} },
    work: { config: { env: {} } },
  },
  members: new Map([
    [
      'scenario-1-coding-agent-0-repeat-1',
      {
        credential: 'TRIAL_MODEL_KEY',
        modelName: 'ANTHROPIC_API_KEY',
        model: { nonce: 'synthetic-trial-nonce' },
      },
    ],
  ]),
  group: undefined,
  provider: deliveredModelKey ? { deliveredModelKey } : undefined,
});

test('a docker trial receives the real model key where a proxied sandbox keeps its placeholder', () => {
  // Docker has no proxy to swap the placeholder, so the agent would authenticate
  // with a hash; E2B keeps the placeholder and its proxy adds the real key.
  expect(runtimeEnvironment(plan('synthetic-delivered-model-key'))).toStrictEqual({
    ANTHROPIC_API_KEY: 'synthetic-trial-nonce',
    TRIAL_MODEL_KEY: 'synthetic-delivered-model-key',
  });
  expect(runtimeEnvironment(plan())).toStrictEqual({
    ANTHROPIC_API_KEY: 'synthetic-trial-nonce',
    TRIAL_MODEL_KEY: 'synthetic-trial-nonce',
  });
});
