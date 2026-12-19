import { metrics } from '@opentelemetry/api';
import {
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
  AggregationTemporality,
} from '@opentelemetry/sdk-metrics';
import { beforeAll, expect, test, vi } from 'vitest';
import { controllerExecutionActionSchema, evaluationRuntimeNode } from '@malm/eval-contracts';
import { createObjectStore } from '@malm/object-storage';
import { openDatabase } from '../../../database/connection.ts';
import { providerControllerConfig } from './config.fixture.ts';
import type { ControllerLoop } from './loop-state.ts';

const runners = vi.hoisted(() => ({
  saved: vi.fn(),
  analysis: vi.fn(),
}));
vi.mock('./saved/main.ts', () => ({
  runControllerSaved: runners.saved,
  failExhaustedSavedAction: vi.fn(),
}));
vi.mock('./requeue.ts', () => ({ requeueAction: vi.fn() }));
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

const { automaticReviewResources } = await import('./actions/automatic-judge.ts');
const { launchParentAction } = await import('./parent-jobs.ts');
const { startNextAnalysis } = await import('./analysis-jobs.ts');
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

const sha = 'a'.repeat(64);
const scope = {
  org_id: '00000000-0000-4000-8000-000000000001',
  evaluation_id: '00000000-0000-4000-8000-000000000002',
  execution_id: '00000000-0000-4000-8000-000000000003',
  request_id: '00000000-0000-4000-8000-000000000004',
  controller_id: '00000000-0000-4000-8000-000000000005',
  action_revision: 1,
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
  captureFailures: new Map(),
  automaticReviewFailures: new Map(),
  startFailures: new Map(),
  active: new Map(),
  control: new Map(),
  scopes: new Map(),
  activeTrials: 0,
  parentActions: new Set(),
  parentJobs: new Map(),
  ownAttemptsRequeued: false,
  recoveryAfter: undefined,
  replacedReleasesSettled: false,
  capacityWaitOn: undefined,
  counts: [],
  analysisOldestWaitingSeconds: 0,
  reviewOldestWaitingSeconds: 0,
  observedAt: 0,
  countRetryAt: 0,
  countsHealthy: false,
  countJob: undefined,
  running: () => false,
  report: () => Promise.resolve(),
  ...overrides,
});

beforeAll(() => {
  runners.saved.mockRejectedValue(new Error('review failed'));
  runners.analysis.mockRejectedValue(new Error('analysis failed'));
});

test('a failed automatic review records the review phase as failed', async () => {
  const loop = loopFor();
  launchParentAction(
    loop,
    controllerExecutionActionSchema.parse({
      protocol: 'controller_execution_action_v1',
      scope,
      phase: 'saved',
      state: 'claimed',
      artifact_sha256: sha,
      automatic_trial_id: 'trial-1',
      resources: automaticReviewResources,
    }),
  );
  await loop.parentJobs.get(`review:${scope.execution_id}:trial-1`);
  const points = await collected('malm.controller.phase.duration');
  expect(
    points
      .filter((point) => point.attributes['phase'] === 'review')
      .map((point) => point.attributes),
  ).toStrictEqual([{ phase: 'review', outcome: 'failed' }]);
});

test('a failed analysis records the analysis phase as failed', async () => {
  const loop = loopFor();
  await startNextAnalysis(loop);
  await loop.parentJobs.get('analysis:analysis-1');
  const points = await collected('malm.controller.phase.duration');
  expect(
    points
      .filter((point) => point.attributes['phase'] === 'analysis')
      .map((point) => point.attributes),
  ).toStrictEqual([{ phase: 'analysis', outcome: 'failed' }]);
});

test('the oldest waiting review renders as its own gauge', async () => {
  observeControllerLoop(
    loopFor({
      countsHealthy: true,
      observedAt: Date.now(),
      analysisOldestWaitingSeconds: 7,
      reviewOldestWaitingSeconds: 42,
    }),
  );
  const points = await collected('malm.controller.review.oldest_waiting');
  expect(points.map((point) => point.value)).toStrictEqual([42]);
});
