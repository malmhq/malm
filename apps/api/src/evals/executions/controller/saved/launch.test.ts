import { expect, test, vi } from 'vitest';
import { InvariantError } from '@malm/contracts';
import { openDatabase } from '../../../../database/connection.ts';
import { providerControllerConfig } from '../config.fixture.ts';
import { actionScopeFor } from '../credentials.fixture.ts';

const delivered = vi.hoisted(() => vi.fn(() => Promise.resolve('real-key')));
vi.mock('../runtime/provider-runtime.ts', () => ({ deliveredModelKey: delivered }));

const { localModelKey, savedChildFailure } = await import('./launch.ts');

const agent = {
  kind: 'claude' as const,
  model: 'claude-sonnet-5-5',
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

const childError = (body: object) =>
  savedChildFailure(1, JSON.stringify({ error: 'CONTROLLER_SAVED_GRADE_FAILED', ...body }) + '\n');

test('only a review refusal that no retry can fix keeps its code', () => {
  const message = 'Assigned reviews require a verified sealed task snapshot.';
  const code = 'EVAL_ASSIGNED_NEEDS_SEALED_SNAPSHOT';
  expect(childError({ code, message })).toMatchObject({ code, message });
  for (const body of [{ code: 'EVAL_REVIEW_ATTEMPT_NOT_PERSISTED', message }, { message }]) {
    expect(childError(body)).toBeInstanceOf(InvariantError);
  }
});
