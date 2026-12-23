import { expect, test } from 'vitest';
import { executionStatusDetailSchema } from '@malm/eval-contracts';
import { buildExecutionStatus } from './execution-status.ts';
import { statusDetailExecutionSchema } from './status.schema.ts';

const id = '20000000-0000-4000-8000-000000000003';
const evaluation = '20000000-0000-4000-8000-000000000002';
const execution = (status: string) =>
  statusDetailExecutionSchema.parse({
    id,
    org_id: '20000000-0000-4000-8000-000000000001',
    evaluation_id: evaluation,
    status,
    cancel_requested_at: null,
    selected_trials: [],
    work_request: {
      request_id: '20000000-0000-4000-8000-000000000004',
      request_hash: 'f'.repeat(64),
      action_revision: 1,
      state: 'started',
      requested_by: { kind: 'api-key', id: 'fixture-key' },
      requested_at: '2026-01-01T00:00:00.000Z',
      action: 'execute',
    },
  });
const trialCounts = {
  queued: 0,
  preparing: 0,
  requested: 0,
  running: 0,
  stopping: 0,
  finalizing: 0,
  completed: 0,
  failed: 0,
  cancelled: 0,
  unknown: 0,
};
const detail = (over: {
  trials: Partial<typeof trialCounts>;
  reviews?: { verified?: number; failed?: number };
  verdicts: { passed: number; failed: number; incomplete: number };
  total: number;
  failure?: { code: string; message: string; next: string };
}) => {
  const trials = { ...trialCounts, ...over.trials };
  const verified = over.reviews?.verified ?? 0;
  const failed = over.reviews?.failed ?? 0;
  return executionStatusDetailSchema.parse({
    observed_at: null,
    stage: 'running',
    total: over.total,
    wait: null,
    preparation_failure: over.failure ?? null,
    trials,
    automatic_reviews: {
      total: verified + failed,
      queued: 0,
      requested: 0,
      verified,
      failed,
      cancelled: 0,
      unknown: 0,
    },
    verdicts: over.verdicts,
    capture: { complete: 0, pending: 0, unavailable: over.total },
    release: {
      verified: 0,
      pending_receipt: 0,
      not_started: over.total,
      unreleased: 0,
      unverified: 0,
      released_unverified: 0,
    },
    report: { ready: false, status: null },
    timings: { requested_at: null, started_at: null, captured_at: null, released_at: null },
  });
};

test('a run mid-trials reports review against the full trial total and no verdict yet', () => {
  expect(
    buildExecutionStatus(
      execution('running'),
      detail({
        total: 10,
        trials: { completed: 4, running: 3, queued: 3 },
        reviews: { verified: 2 },
        verdicts: { passed: 0, failed: 0, incomplete: 10 },
      }),
      [],
    ),
  ).toStrictEqual({
    stage: 'trials',
    stages: {
      trials: { state: 'running', done: 4, total: 10, failed: 0 },
      review: { state: 'running', done: 2, total: 10, failed: 0 },
      analysis: { state: 'not_started', done: 0, total: 0, failed: 0 },
    },
    verdict: null,
    mark: 'running',
    failure: null,
  });
});

test('a graded run is not done until its analysis ends, and a failed analysis keeps the verdict', () => {
  const graded = detail({
    total: 2,
    trials: { completed: 2 },
    reviews: { verified: 2 },
    verdicts: { passed: 1, failed: 1, incomplete: 0 },
  });
  const done = execution('completed');
  const withAnalysis = (status: 'running' | 'completed' | 'error', message: string | null = null) =>
    buildExecutionStatus(done, graded, [{ reviewer_index: 1, status, message }]);
  // A finished run: all trials passed, else failed under half, else mixed.
  const markOf = (passed: number, total: number) =>
    buildExecutionStatus(
      done,
      detail({
        total,
        trials: { completed: total },
        reviews: { verified: total },
        verdicts: { passed, failed: total - passed, incomplete: 0 },
      }),
      [],
    ).mark;
  expect([
    markOf(6, 6),
    markOf(3, 6),
    markOf(4, 6),
    markOf(2, 6),
    markOf(1, 3),
    markOf(0, 6),
  ]).toStrictEqual(['passed', 'mixed', 'mixed', 'failed', 'failed', 'failed']);
  expect(buildExecutionStatus(done, graded, [])).toMatchObject({
    stage: 'analysis',
    verdict: 'failed',
    stages: { analysis: { state: 'not_started' } },
  });
  expect(withAnalysis('running')).toMatchObject({
    stage: 'analysis',
    stages: { analysis: { state: 'running', done: 0, total: 1 } },
  });
  expect(withAnalysis('completed')).toMatchObject({
    stage: 'done',
    stages: { analysis: { state: 'completed', done: 1, total: 1, failed: 0 } },
    failure: null,
  });
  expect(withAnalysis('error', 'Reviewer crashed.')).toStrictEqual({
    stage: 'done',
    stages: {
      trials: { state: 'completed', done: 2, total: 2, failed: 0 },
      review: { state: 'completed', done: 2, total: 2, failed: 0 },
      analysis: { state: 'failed', done: 0, total: 1, failed: 1 },
    },
    verdict: 'failed',
    mark: 'mixed',
    failure: {
      stage: 'analysis',
      code: 'ANALYSIS_FAILED',
      message: 'Reviewer crashed.',
      next: `Run malm execution render --evaluation ${evaluation} --execution ${id} to regenerate the report; a new report starts a new analysis.`,
    },
  });
});

test('an old analysis outcome is not the current one while the run is unsettled', () => {
  const graded = detail({
    total: 2,
    trials: { completed: 2 },
    reviews: { verified: 2 },
    verdicts: { passed: 2, failed: 0, incomplete: 0 },
  });
  const old = (status: 'completed' | 'error') => [
    { reviewer_index: 1, status, message: 'Reviewer crashed.' },
  ];
  expect(buildExecutionStatus(execution('running'), graded, old('error'))).toMatchObject({
    stage: 'analysis',
    stages: { analysis: { state: 'not_started', done: 0, total: 0, failed: 0 } },
    failure: null,
  });
  expect(buildExecutionStatus(execution('running'), graded, old('completed'))).toMatchObject({
    stage: 'analysis',
    stages: { analysis: { state: 'completed', done: 1, total: 1, failed: 0 } },
    failure: null,
  });
});

test('a failed preparation is a failed trials stage with the controller cause', () => {
  expect(
    buildExecutionStatus(
      execution('failed'),
      detail({
        total: 3,
        trials: { failed: 3 },
        verdicts: { passed: 0, failed: 0, incomplete: 3 },
        failure: {
          code: 'SANDBOX_START_TIMEOUT',
          message: 'No sandbox started.',
          next: 'Retry the execution.',
        },
      }),
      [],
    ),
  ).toStrictEqual({
    stage: 'done',
    stages: {
      trials: { state: 'failed', done: 0, total: 3, failed: 3 },
      review: { state: 'not_started', done: 0, total: 3, failed: 0 },
      analysis: { state: 'not_started', done: 0, total: 0, failed: 0 },
    },
    verdict: 'incomplete',
    mark: 'failed',
    failure: {
      stage: 'trials',
      code: 'SANDBOX_START_TIMEOUT',
      message: 'No sandbox started.',
      next: 'Retry the execution.',
    },
  });
});

test('a stage that finished before the run failed or was cancelled keeps its own state', () => {
  const mixed = detail({
    total: 2,
    trials: { completed: 1, failed: 1 },
    reviews: { verified: 1 },
    verdicts: { passed: 1, failed: 0, incomplete: 1 },
  });
  expect(buildExecutionStatus(execution('failed'), mixed, [])).toMatchObject({
    stage: 'done',
    stages: { trials: { state: 'completed' }, review: { state: 'completed' } },
    verdict: 'incomplete',
  });
  expect(
    buildExecutionStatus(
      execution('unknown'),
      detail({
        total: 2,
        trials: { completed: 1, unknown: 1 },
        verdicts: { passed: 0, failed: 0, incomplete: 2 },
      }),
      [],
    ),
  ).toMatchObject({
    stage: 'done',
    stages: { trials: { state: 'failed' } },
    verdict: 'incomplete',
  });
});

test('a stage whose items were all cancelled is cancelled, and an unreviewable run does not stay running', () => {
  expect(
    buildExecutionStatus(
      execution('cancelled'),
      detail({
        total: 2,
        trials: { cancelled: 2 },
        verdicts: { passed: 0, failed: 0, incomplete: 2 },
      }),
      [],
    ),
  ).toMatchObject({
    stage: 'done',
    stages: { trials: { state: 'cancelled', done: 0, total: 2, failed: 0 } },
    verdict: 'incomplete',
  });
  expect(
    buildExecutionStatus(
      execution('completed'),
      detail({
        total: 2,
        trials: { completed: 2 },
        reviews: { verified: 1 },
        verdicts: { passed: 1, failed: 0, incomplete: 1 },
      }),
      [],
    ),
  ).toMatchObject({ stages: { review: { state: 'completed', done: 1, total: 2 } } });
});

test.each(['failed', 'cancelled'])(
  'a %s run keeps the analysis stage while its analysis runs, then is done',
  (status) => {
    const mixed = detail({
      total: 2,
      trials: { completed: 1, failed: 1 },
      reviews: { verified: 1 },
      verdicts: { passed: 1, failed: 0, incomplete: 1 },
    });
    const withAnalysis = (analysis: 'preparing' | 'completed') =>
      buildExecutionStatus(execution(status), mixed, [
        { reviewer_index: 0, status: analysis, message: null },
      ]);
    expect(withAnalysis('preparing')).toMatchObject({
      stage: 'analysis',
      stages: { analysis: { state: 'running' } },
    });
    expect(withAnalysis('completed')).toMatchObject({ stage: 'done' });
  },
);

test('a completed run whose reviewable trials were never reviewed reports review as not run', () => {
  expect(
    buildExecutionStatus(
      execution('completed'),
      detail({
        total: 2,
        trials: { completed: 2 },
        verdicts: { passed: 0, failed: 0, incomplete: 2 },
      }),
      [],
    ).stages.review,
  ).toStrictEqual({
    state: 'not_run',
    done: 0,
    total: 2,
    failed: 0,
    reason:
      'The execution completed but none of its 2 reviewable trials was reviewed, so they have no verdict. Rerun the execution to review them.',
  });
});
