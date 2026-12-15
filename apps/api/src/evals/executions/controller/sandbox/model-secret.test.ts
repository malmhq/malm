import { expect, test } from 'vitest';
import { ensureProviderSecret } from './model-secret.ts';

const record = { id: '00000000-0000-4000-8000-000000000001', revision: 1, value: 'model-key' };

test('a sandbox without a header proxy has no provider secret store for the model key', async () => {
  await expect(
    ensureProviderSecret({
      provider: 'docker',
      orgId: '00000000-0000-4000-8000-000000000002',
      modelSecret: 'anthropic',
      record,
      providerKey: 'provider-key',
      run: () => Promise.reject(new Error('the provider must not be called')),
    }),
  ).rejects.toMatchObject({ code: 'SANDBOX_FEATURE_UNSUPPORTED' });
});

test('a sandbox with a header proxy stores the key once and names it', async () => {
  const calls: object[] = [];
  const name = await ensureProviderSecret({
    provider: 'e2b',
    orgId: '00000000-0000-4000-8000-000000000002',
    modelSecret: 'anthropic',
    record,
    providerKey: 'provider-key',
    run: (request) => {
      calls.push(request);
      return Promise.resolve(
        calls.length === 1
          ? { action: 'get', found: false }
          : { action: 'write', secret_id: 'stored', version: 1 },
      );
    },
  });
  expect(name).toMatch(/^malm-model-[0-9a-f]{40}$/u);
  expect(calls).toHaveLength(2);
});
