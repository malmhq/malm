import { expect, test } from 'vitest';
import { ApiError } from '@malm/contracts';
import { modelProxyRule, modelSecretMissing, modelSecretProvider } from './model-secret.ts';

const agent = (kind: 'claude' | 'codex' | 'opencode', model: string) => ({
  kind,
  model,
  auth: { kind: 'api-key' as const, key_env: 'MODEL_KEY' },
});

test('the model secret is named after the provider of the selected model', () => {
  expect(modelSecretProvider(agent('claude', 'claude-sonnet-5-5'))).toBe('anthropic');
  expect(modelSecretProvider(agent('codex', 'gpt-5.5'))).toBe('openai');
  expect(modelSecretProvider(agent('opencode', 'deepseek/deepseek-flash'))).toBe('deepseek');
  expect(modelSecretProvider(agent('opencode', 'anthropic/claude-sonnet-5-5'))).toBe('anthropic');
});

test('a missing model secret names the provider, its key variable and the CLI command', () => {
  const error = modelSecretMissing('deepseek');
  expect(error).toBeInstanceOf(ApiError);
  expect({ code: error.code, status: error.status }).toStrictEqual({
    code: 'SANDBOX_MODEL_SECRET_MISSING',
    status: 409,
  });
  expect(error.hint).toContain('malm secrets add deepseek --use model --from-env DEEPSEEK_API_KEY');
});

test('OpenCode Go is proxied by host with one Bearer rule for every protocol', () => {
  expect(modelProxyRule('opencode-go')).toStrictEqual({
    host: 'opencode.ai',
    header: 'Authorization',
    prefix: 'Bearer ',
  });
});
