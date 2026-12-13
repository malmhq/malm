import { expect, test } from 'vitest';
import { dockerSandboxProvider } from '@malm/contracts';
import { ControllerOperationError, describeControllerFailure } from '../diagnostics.ts';
import { providerControllerConfig } from '../config.fixture.ts';
import { requireProviderPlanSupport } from './provider-runtime.ts';

const config = providerControllerConfig();

test('a provider sandbox refuses a plan login with a stable code and an API-key hint', () => {
  for (const [plan, provider] of [
    ['claude-plan', 'anthropic'],
    ['chatgpt-plan', 'openai'],
  ] as const) {
    let error: unknown;
    try {
      requireProviderPlanSupport('e2b', plan);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ControllerOperationError);
    expect(error instanceof ControllerOperationError ? error.code : undefined).toStrictEqual(
      'SANDBOX_FEATURE_UNSUPPORTED',
    );
    const cause = describeControllerFailure(config, error);
    expect(cause.code).toStrictEqual('SANDBOX_FEATURE_UNSUPPORTED');
    expect(cause.message).toContain('local Docker sandbox');
    expect(cause.next).toContain(`malm secrets add ${provider} --use model`);
    expect(cause.next).toContain('API key');
  }
});

test('the local Docker sandbox accepts the plan login', () => {
  expect(() => {
    requireProviderPlanSupport(dockerSandboxProvider, 'claude-plan');
  }).not.toThrow();
  expect(() => {
    requireProviderPlanSupport('e2b', null);
  }).not.toThrow();
});
