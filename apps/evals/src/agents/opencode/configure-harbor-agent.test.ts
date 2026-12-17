import { expect, test } from 'vitest';
import { configureOpenCodeAgent } from './configure-harbor-agent.ts';

const planAgent = {
  kind: 'opencode',
  model: 'opencode-go/glm-5',
  auth: { kind: 'opencode-go-plan' },
} as const;

test('an OpenCode agent on the Go plan mounts its login and carries no key, placeholder or credential', () => {
  const { agent } = configureOpenCodeAgent(planAgent, 0, '/run/malm-plan/opencode-go/key');
  expect(agent.env).toStrictEqual({});
  expect(agent.kwargs).toMatchObject({ mounted_api_key_path: '/run/malm-plan/opencode-go/key' });
  expect(agent.kwargs).not.toHaveProperty('direct_credential');
});
