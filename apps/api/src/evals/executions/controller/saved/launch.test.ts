import { expect, test, vi } from 'vitest';
import { InvariantError } from '@malm/contracts';
import { openDatabase } from '../../../../database/connection.ts';
import { providerControllerConfig } from '../config.fixture.ts';
import { actionScopeFor } from '../credentials.fixture.ts';

const delivered = vi.hoisted(() => vi.fn(() => Promise.resolve('real-key')));
vi.mock('../runtime/provider-runtime.ts', () => ({ deliveredModelKey: delivered }));

const { localModelKey, savedChildFailure } = await import('./launch.ts');

const agent = {
  harness: 'claude' as const,
  model: 'anthropic/claude-sonnet-5-5',
  host: 'anthropic' as const,
  auth: { kind: 'api-key' as const, key_env: 'ANTHROPIC_API_KEY' },
};
const run = (sandboxHeaderProxy: boolean) => ({
  runtime: providerControllerConfig(),
  pool: openDatabase('postgresql://fixture@127.0.0.1:1/malm'),
  scope: actionScopeFor('00000000-0000-4000-8000-000000000001'),
  sandboxHeaderProxy,
});

test('the reviewer key is delivered only where the sandbox has no header proxy', async () => {
  await localModelKey(run(false), agent);
  expect(delivered).toHaveBeenLastCalledWith(expect.objectContaining({ delivery: 'delivered' }));
  await localModelKey(run(true), agent);
  expect(delivered).toHaveBeenLastCalledWith(expect.objectContaining({ delivery: 'proxy' }));
});

const childError = (code: string, automatic: boolean) =>
  savedChildFailure(
    {
      code: 1,
      stderr:
        JSON.stringify({ error: 'CONTROLLER_SAVED_GRADE_FAILED', code, message: 'No.' }) + '\n',
    },
    { automatic },
  );

// The black-box flow covers the automatic refusal; these two must keep being retried.
test('a manual review and a refusal a retry can pass keep the generic failure', () => {
  expect(childError('EVAL_ASSIGNED_NEEDS_SEALED_SNAPSHOT', false)).toBeInstanceOf(InvariantError);
  expect(childError('EVAL_REVIEW_ATTEMPT_NOT_PERSISTED', true)).toBeInstanceOf(InvariantError);
});
