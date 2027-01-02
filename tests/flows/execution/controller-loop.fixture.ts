import { evaluationRuntimeNode } from '@malm/eval-contracts';
import type { ControllerLoop } from '../../../apps/api/src/evals/executions/controller/loop-state.ts';

/** A controller loop with nothing running; `report` collects what a pass reported. */
export const controllerLoop = (
  host: Pick<ControllerLoop, 'config' | 'pool' | 'store'>,
  report: (error: unknown) => void = () => {},
): ControllerLoop => ({
  ...host,
  shutdown: new AbortController(),
  runtimeManifest: { node: evaluationRuntimeNode, files: {} },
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
  report: (error) => {
    report(error);
    return Promise.resolve();
  },
});
