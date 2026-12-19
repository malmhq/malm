import { expect, test, vi } from 'vitest';
import { openDatabase } from '../../../../database/connection.ts';
import { closeSavedTrial } from './context.ts';

const closeControllerSavedGrade = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('../actions/saved-grade.ts', () => ({
  closeControllerSavedGrade,
  commitControllerSavedGrade: vi.fn(),
}));

const context = () => ({
  pool: openDatabase('postgresql://fixture@127.0.0.1:1/malm'),
  scope: {
    org_id: '00000000-0000-4000-8000-000000000001',
    evaluation_id: '00000000-0000-4000-8000-000000000002',
    execution_id: '00000000-0000-4000-8000-000000000003',
    request_id: '00000000-0000-4000-8000-000000000004',
    controller_id: '00000000-0000-4000-8000-000000000005',
    action_revision: 1,
  },
  failedTrials: new Set<string>(),
});

test('a trial closed as failed makes the action report failure', async () => {
  const run = context();
  await closeSavedTrial(run, 'trial-1', false);
  expect([...run.failedTrials]).toStrictEqual(['trial-1']);
  expect(closeControllerSavedGrade).toHaveBeenLastCalledWith(
    run.pool,
    { scope: run.scope, trial: 'trial-1' },
    'failed',
  );
});

test('a cancelled trial does not make the action report failure', async () => {
  const run = context();
  await closeSavedTrial(run, 'trial-1', true);
  expect(run.failedTrials.size).toBe(0);
  expect(closeControllerSavedGrade).toHaveBeenLastCalledWith(
    run.pool,
    { scope: run.scope, trial: 'trial-1' },
    'cancelled',
  );
});
