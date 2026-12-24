import type * as Account from '../../account.ts';
import type * as ExecutionAccess from './access.ts';
import { expect, beforeEach, test, vi } from 'vitest';

const boundary = vi.hoisted(() => ({ account: vi.fn(), execution: vi.fn(), evidence: vi.fn() }));
vi.mock('../../account.ts', async (original) => ({
  ...(await original<typeof Account>()),
  loadAccount: boundary.account,
}));
vi.mock('./access.ts', async (original) => ({
  ...(await original<typeof ExecutionAccess>()),
  readExecution: boundary.execution,
  executionReadError: (error: Error) => error,
}));
vi.mock('../results/context.ts', () => ({
  loadEvidence: boundary.evidence,
  unchanged: vi.fn(),
}));

import { watchExecution } from './watch.ts';
import { readResults } from '../results/results.ts';

const id = '20000000-0000-4000-8000-000000000001';
const account = { profile: 'fixture', allowLoopbackHttp: false };
const execution = {
  id: id,
  evaluation_id: id,
  status: 'completed',
  selected_trials: [],
  cancel_requested_at: null,
  work_request: { request_id: id, action_revision: 1, action: 'execute' },
};

beforeEach(() => {
  vi.clearAllMocks();
  boundary.account.mockResolvedValue({
    origin: 'https://fixture.invalid',
    profile: 'fixture',
    identity: { organization: { id } },
  });
  boundary.execution.mockResolvedValue(execution);
  boundary.evidence.mockResolvedValue({
    execution,
    manifest: null,
    hash: null,
    current: false,
    source: null,
  });
});

test('result reads always identify their action and preserve an incomplete verdict', async () => {
  expect(
    await readResults(
      account,
      { execution: id, check: true },
      { expectedAction: execution.work_request },
    ),
  ).toStrictEqual({
    data: {
      evaluation_id: id,
      execution_id: id,
      current_request_id: id,
      action_revision: 1,
      status: 'completed',
      checkpoint_sha256: null,
      evidence: 'unavailable',
      verdict: 'incomplete',
      trials: [],
    },
    analysis: null,
    exitCode: 3,
  });
});

test('result reads carry each recorded trial launch cause', async () => {
  const cause = {
    trial_id: id,
    attempt: 1,
    code: 'CHILD_STAGING_FAILED',
    message: 'Child input staging failed; the pod never received its invocation.',
    next: 'Retry the execution; the unverified pod is deleted by UID.',
  };
  boundary.evidence.mockResolvedValue({
    execution: {
      ...execution,
      status_detail: {
        trial_failures: [cause],
      },
    },
    manifest: null,
    hash: null,
    current: false,
    source: null,
  });
  const result = await readResults(
    account,
    { execution: id, check: true },
    { expectedAction: execution.work_request },
  );
  expect('trial_failures' in result.data ? result.data.trial_failures : undefined).toStrictEqual([
    cause,
  ]);
});

test('a cancelled execution with every stop and release verified reports the release and exits 3', async () => {
  const status_detail = {
    stage: 'cancelled',
    total: 1,
    wait: null,
    release: {
      verified: 1,
      pending_receipt: 0,
      not_started: 0,
      unreleased: 0,
      unverified: 0,
      released_unverified: 0,
    },
  };
  boundary.execution.mockResolvedValue({
    ...execution,
    status: 'cancelled',
    cancel_requested_at: '2026-12-07T08:00:00.000Z',
    status_detail,
  });
  const result = await watchExecution(account, { execution: id });
  expect(result.exitCode).toBe(3);
  expect(result.data.observation.reason).toBe('terminal');
  expect(result.data.observation.resource_release).toBe('acknowledged');
  expect(result.data.observation.next_action.argv.slice(-3)).toStrictEqual([
    'execution',
    'results',
    id,
  ]);
});

test('a finished execution released but unconfirmed by the provider says where to check', async () => {
  const status_detail = {
    stage: 'cancelled',
    total: 2,
    wait: null,
    release: {
      verified: 1,
      pending_receipt: 0,
      not_started: 0,
      unreleased: 0,
      unverified: 0,
      released_unverified: 1,
    },
  };
  boundary.execution.mockResolvedValue({ ...execution, status: 'cancelled', status_detail });
  const result = await watchExecution(account, { execution: id });
  expect(result.data.observation.resource_release).toBe('released_unverified');
  expect(result.data.observation.message).toContain('may still be running');
  expect(result.data.observation.message).toContain('provider dashboard');
});

test.each([
  {
    release: {
      verified: 0,
      pending_receipt: 1,
      not_started: 0,
      unreleased: 0,
      unverified: 0,
      released_unverified: 0,
    },
  },
])('a release with a pending receipt stays unverified: %j', async ({ release }) => {
  vi.useFakeTimers();
  const status_detail = {
    stage: 'cancelled',
    total: 1,
    wait: null,
    release,
  };
  boundary.execution.mockResolvedValue({ ...execution, status: 'cancelled', status_detail });
  try {
    const result = await watchExecution(account, { execution: id, timeout: 1 });
    expect(result.data.observation.resource_release).toBe('unverified');
  } finally {
    vi.useRealTimers();
  }
});

test.each(['failed', 'cancelled'])(
  'a %s execution is not done while its analysis is still running',
  async (status) => {
    const running = {
      ...execution,
      status,
      stage: 'analysis',
      analysis: {
        id,
        state: 'preparing',
        error: null,
        last_success_id: null,
        step: 'building_image',
        updated_at: '2026-12-24T00:00:00.000Z',
      },
    };
    boundary.execution
      .mockResolvedValueOnce(running)
      .mockResolvedValue({ ...running, stage: 'done' });
    vi.useFakeTimers();
    try {
      const pending = watchExecution(account, { execution: id, interval: 1 });
      await vi.advanceTimersByTimeAsync(1000);
      const result = await pending;
      expect(boundary.execution).toHaveBeenCalledTimes(2);
      expect(result.exitCode).toBe(3);
      expect(result.data.observation.reason).toBe('terminal');
    } finally {
      vi.useRealTimers();
    }
  },
);
