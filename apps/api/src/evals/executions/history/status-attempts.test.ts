import { expect, test } from 'vitest';
import { ControllerOperationError } from '../controller/diagnostics.ts';
import { countAttempts, proves } from './status-attempts.ts';
import { classifyUnmaterialized } from './trials.ts';

test('an invalid sandbox record proves nothing', () => {
  expect(
    proves(() => {
      throw new ControllerOperationError('SANDBOX_RECORD_INVALID', 'invalid');
    }),
  ).toBe(false);
});

test('an unexpected failure while checking a record surfaces', () => {
  const failure = new TypeError('bug');
  expect(() =>
    proves(() => {
      throw failure;
    }),
  ).toThrow(failure);
});

test('a no-start release with an unconfirmed placement is reported as released, unverified', () => {
  const scope = {
    org_id: '00000000-0000-4000-8000-000000000001',
    execution_id: '00000000-0000-4000-8000-000000000002',
    trial_id: `scenario-1-${['coding', 'agent'].join('-')}-0-repeat-1`,
    attempt: 1,
    request_id: '00000000-0000-4000-8000-000000000003',
    controller_id: '60000000-0000-4000-8000-000000000001',
  };
  const attempt = {
    ...scope,
    status: 'failed' as const,
    claimed_at: null,
    start_granted_at: null,
    released_at: '2026-01-01T00:00:00.000Z',
    task_may_have_started: false,
    sandbox: null,
    safe_failure: {
      protocol: 'controller_no_start_v1',
      scope,
      workspace_absent: true,
      placement: 'unconfirmed',
      host: { unit: `malm-trial-${'a'.repeat(32)}`, observed_at: '2026-01-01T00:00:00.000Z' },
      observed_at: '2026-01-01T00:00:00.000Z',
    },
    capture_checkpoint_applied_at: null,
    checkpoint_sha256: null,
    capture_state: null,
    capture_sha256: null,
    release_proof: null,
    release_receipt_pending: null,
    capture_outcome: null,
    saved_outcome: null,
    verdict: null,
  };
  expect(countAttempts([attempt], classifyUnmaterialized(0, null)).release).toMatchObject({
    released_unverified: 1,
    not_started: 0,
  });
});
