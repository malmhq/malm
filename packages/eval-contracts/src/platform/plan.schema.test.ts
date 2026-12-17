import { expect, test } from 'vitest';
import { credentialDelivery, planCredentials } from './plan.schema.ts';

test('every credential type resolves to one delivery on a sandbox with and without a header proxy', () => {
  const credentials = ['api-key', 'claude-plan', 'chatgpt-plan', 'opencode-go-plan'] as const;
  const resolved = Object.fromEntries(
    credentials.map((credential) => [
      credential,
      {
        proxy: credentialDelivery(credential, { headerProxy: true }),
        noProxy: credentialDelivery(credential, { headerProxy: false }),
      },
    ]),
  );
  expect(resolved).toStrictEqual({
    'api-key': { proxy: 'proxy', noProxy: 'delivered' },
    'claude-plan': { proxy: 'delivered', noProxy: 'delivered' },
    'chatgpt-plan': { proxy: 'delivered', noProxy: 'delivered' },
    'opencode-go-plan': { proxy: 'delivered', noProxy: 'delivered' },
  });
});

test('each plan login is data: the staged file and the file the agent reads', () => {
  expect(planCredentials).toStrictEqual({
    'claude-plan': {
      stagedFile: 'claude-token',
      sandboxPath: '/run/malm-plan/claude/oauth-token',
    },
    'chatgpt-plan': {
      stagedFile: 'chatgpt-auth.json',
      sandboxPath: '/run/malm-plan/chatgpt/auth.json',
    },
    'opencode-go-plan': {
      stagedFile: 'opencode-go-key',
      sandboxPath: '/run/malm-plan/opencode-go/key',
    },
  });
});
