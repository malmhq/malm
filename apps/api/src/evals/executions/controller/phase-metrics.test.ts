import { metrics } from '@opentelemetry/api';
import {
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
  AggregationTemporality,
} from '@opentelemetry/sdk-metrics';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { controllerExecutionActionSchema, evaluationRuntimeNode } from '@malm/eval-contracts';
import { createObjectStore } from '@malm/object-storage';
import { openDatabase } from '../../../database/connection.ts';
import { providerControllerConfig } from './config.fixture.ts';
import type { ControllerLoop } from './loop-state.ts';
import type * as SavedActions from './actions/saved.ts';
import type * as SavedContext from './saved/context.ts';
import type { SavedActionContext, SavedTrialRow } from './saved/context.ts';

const runners = vi.hoisted(() => ({
  analysis: vi.fn(),
  child: vi.fn(),
}));
// One trial's review is real; its sealed inputs, grading child and publication are not.
vi.mock('./actions/saved.ts', async (original) => ({
  ...(await original<typeof SavedActions>()),
  readControllerSavedWork: () => Promise.resolve({ cancelled: false, organization_live: true }),
}));
vi.mock('./saved/context.ts', async (original) => ({
  ...(await original<typeof SavedContext>()),
  assertPrivateDirectory: vi.fn(),
}));
vi.mock('./saved/launch.ts', () => ({
  readSavedInputs: () => Promise.resolve({}),
  planSavedLaunch: () => Promise.resolve({}),
  launchQueuedTrial: runners.child,
}));
vi.mock('./saved/publish.ts', () => ({ publishSavedGrade: vi.fn() }));
vi.mock('../../analysis/controller/main.ts', () => ({ runControllerAnalysis: runners.analysis }));
vi.mock('../../analysis/controller.ts', () => ({
  analysisControllerScope: () => ({}),
  analysisReaderInstalled: () => true,
  claimAnalysis: () => Promise.resolve({ id: 'analysis-1' }),
  pendingAnalyses: () => Promise.resolve([{ id: 'analysis-1', source: {} }]),
  refuseUnsupportedReadyAnalysis: vi.fn(),
}));

const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3_600_000 });
metrics.setGlobalMeterProvider(new MeterProvider({ readers: [reader] }));

const { startNextAnalysis } = await import('./analysis-jobs.ts');
const { runSavedTrial } = await import('./saved/trial.ts');
const { runSavedReviewers } = await import('./saved/parallel.ts');
const { observeControllerLoop } = await import('./telemetry.ts');

const collected = async (name: string) => {
  await reader.forceFlush();
  return exporter
    .getMetrics()
    .flatMap(({ scopeMetrics }) => scopeMetrics)
    .flatMap(({ metrics: list }) => list)
    .filter((metric) => metric.descriptor.name === name)
    .flatMap(({ dataPoints }) =>
      dataPoints.map(({ attributes, value }) => ({ attributes, value })),
    );
};

const loopFor = (overrides: Partial<ControllerLoop> = {}): ControllerLoop => ({
  config: providerControllerConfig(),
  pool: openDatabase('postgresql://fixture@127.0.0.1:1/malm'),
  store: createObjectStore({
    endpoint: 'http://127.0.0.1:1',
    region: 'auto',
    accessKeyId: 'fixture',
    secretAccessKey: 'fixture',
  }),
  shutdown: new AbortController(),
  runtimeManifest: {
    node: evaluationRuntimeNode,
    files: { 'dist/controller-analysis.js': { sha256: sha, bytes: 1 } },
  },
  retryAfter: new Map(),
  reviewsPassedOver: [],
  captureFailures: new Map(),
  captures: new Set(),
  automaticReviewFailures: new Map(),
  startFailures: new Map(),
  materializationFailures: new Map(),
  active: new Map(),
  control: new Map(),
  scopes: new Map(),
  activeTrials: 0,
  parentActions: new Set(),
  parentJobs: new Map(),
  ownAttemptsRequeued: false,
  ownJobsRequeued: false,
  waitingJobs: new Map(),
  recoveryAfter: undefined,
  replacedReleasesSettled: false,
  counts: [],
  analysisOldestWaitingSeconds: 0,
  observedAt: 0,
  countRetryAt: 0,
  countsHealthy: false,
  countJob: undefined,
  running: () => false,
  report: () => Promise.resolve(),
  ...overrides,
});

const histogramCount = (value: Awaited<ReturnType<typeof collected>>[number]['value']) =>
  typeof value === 'number' ? value : value.count;

/** Run one job and return the outcome its phase recorded since the last call. */
const seen: Record<string, Record<string, number>> = {};
const recordedOutcome = async (phase: string, run: () => Promise<unknown>) => {
  await run();
  const counts = Object.fromEntries(
    (await collected('malm.controller.phase.duration'))
      .filter((point) => point.attributes['phase'] === phase)
      .map((point) => [String(point.attributes['outcome']), histogramCount(point.value)]),
  );
  const before = (seen[phase] ??= {});
  const changed = Object.keys(counts).filter((outcome) => counts[outcome] !== before[outcome]);
  seen[phase] = counts;
  return changed;
};

const sha = 'a'.repeat(64);
const scope = {
  org_id: '00000000-0000-4000-8000-000000000001',
  evaluation_id: '00000000-0000-4000-8000-000000000002',
  execution_id: '00000000-0000-4000-8000-000000000003',
  request_id: '00000000-0000-4000-8000-000000000004',
  controller_id: '00000000-0000-4000-8000-000000000005',
  action_revision: 1,
};
const resources = {
  concurrency: 2,
  cpu_millis: 2500,
  memory_mib: 2816,
  disk_mib: 256,
  pids: 256,
  timeout_seconds: 0,
};

const savedExecution = (reviewing: boolean): SavedActionContext => {
  const { config, pool, store, shutdown } = loopFor();
  return {
    config,
    pool,
    store,
    scope,
    action: controllerExecutionActionSchema.parse({
      protocol: 'controller_execution_action_v1',
      scope,
      phase: 'saved',
      state: 'claimed',
      artifact_sha256: sha,
      resources,
    }),
    runtime: config,
    root: join(tmpdir(), 'malm-phase-metrics'),
    reviewing,
    parallel: true,
    signal: shutdown.signal,
    workSignal: shutdown.signal,
    trialUnit: () => 'unit',
    failedTrials: new Set(),
    sandboxMode: 'local',
    sandboxProvider: null,
    sandboxHeaderProxy: false,
    confirm: vi.fn(),
  };
};

const trialRow = (id: string): SavedTrialRow => ({
  trial_id: id,
  attempt: 1,
  grade_id: scope.request_id,
  created_at: '2026-01-01T00:00:00.000Z',
  native_checkpoint: { key: 'captures/native.json', sha256: sha, bytes: 1 },
  baseline_checkpoint: null,
  state: 'queued',
  request_sha256: null,
  checkpoint: null,
  outcome: null,
});

/** A manual review: one job reviewing its trials side by side. */
const runSavedJob = (reviewing: boolean, trials: string[]) => {
  const run = savedExecution(reviewing);
  return runSavedReviewers(trials.map(trialRow), { concurrency: 2, signal: run.signal }, (trial) =>
    runSavedTrial(run, trial),
  );
};

const runReview = () => runSavedJob(true, ['trial-1']);

const runAnalysis = async () => {
  const loop = loopFor();
  await startNextAnalysis(loop);
  await loop.parentJobs.get('analysis:analysis-1');
};

test('a review that throws records the review phase as failed', async () => {
  runners.child.mockRejectedValueOnce(new Error('review failed'));
  expect(
    await recordedOutcome('review', () => expect(runReview()).rejects.toThrow('review failed')),
  ).toStrictEqual(['failed']);
});

test('a review whose trial was closed failed records the review phase as failed', async () => {
  const run = savedExecution(true);
  runners.child.mockImplementationOnce(() => {
    run.failedTrials.add('trial-1');
    return Promise.resolve(false);
  });
  expect(
    await recordedOutcome('review', () => runSavedTrial(run, trialRow('trial-1'))),
  ).toStrictEqual(['failed']);
});

test('a manual review records one review per trial it reviews', async () => {
  runners.child.mockResolvedValue(true);
  await recordedOutcome('review', () => runSavedJob(true, ['trial-1']));
  const before = seen['review']?.['completed'] ?? 0;
  await recordedOutcome('review', () => runSavedJob(true, ['trial-1', 'trial-2', 'trial-3']));
  expect(seen['review']?.['completed']).toBe(before + 3);
});

test('a saved grade or render is not measured as a review', async () => {
  runners.child.mockResolvedValue(true);
  expect(await recordedOutcome('review', () => runSavedJob(false, ['trial-1']))).toStrictEqual([]);
});

test('an analysis that throws records the analysis phase as failed', async () => {
  runners.analysis.mockRejectedValueOnce(new Error('analysis failed'));
  expect(await recordedOutcome('analysis', runAnalysis)).toStrictEqual(['failed']);
});

test('an analysis that settled in error records the analysis phase as failed', async () => {
  runners.analysis.mockResolvedValueOnce(true);
  expect(await recordedOutcome('analysis', runAnalysis)).toStrictEqual(['failed']);
});

test('an analysis that publishes or is cancelled records the analysis phase as completed', async () => {
  runners.analysis.mockResolvedValueOnce(false);
  expect(await recordedOutcome('analysis', runAnalysis)).toStrictEqual(['completed']);
});

test('the active work gauge counts held trials and running reviews and analyses', async () => {
  const row = { retention_state: 'held' as const, unobserved_running: 0 };
  observeControllerLoop(
    loopFor({
      counts: [
        { ...row, status: 'queued', count: 5 },
        { ...row, status: 'running', count: 2 },
        { ...row, status: 'finalizing', count: 1 },
      ],
      countsHealthy: true,
      observedAt: Date.now(),
    }),
  );
  const activeWork = (trial: number, review: number, analysis: number) => [
    { attributes: { kind: 'trial' }, value: trial },
    { attributes: { kind: 'review' }, value: review },
    { attributes: { kind: 'analysis' }, value: analysis },
  ];
  const latest = async () => (await collected('malm.controller.active_work')).slice(-3);

  const finishReviews = Promise.withResolvers<boolean>();
  const failAnalysis = Promise.withResolvers<boolean>();
  runners.child.mockReturnValue(finishReviews.promise);
  runners.analysis.mockReturnValueOnce(failAnalysis.promise);
  // Three trials on two runners: two reviews run now, not one for the whole job.
  const jobs = [runSavedJob(true, ['trial-1', 'trial-2', 'trial-3']), runAnalysis()];
  await vi.waitFor(async () => {
    expect(await latest()).toStrictEqual(activeWork(3, 2, 1));
  });

  finishReviews.resolve(true);
  failAnalysis.reject(new Error('analysis failed'));
  await Promise.all(jobs);
  expect(await latest()).toStrictEqual(activeWork(3, 0, 0));
});
