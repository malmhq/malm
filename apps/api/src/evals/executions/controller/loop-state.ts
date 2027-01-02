import type { ObjectStore } from '@malm/object-storage';
import type { ControllerScope } from '@malm/eval-contracts';
import type { Database } from '../../../database/connection.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import type { ReportScope } from './diagnostics.ts';
import type { readControllerCounts } from './monitoring.ts';
import type { verifyControllerRuntime } from './release.ts';

/** A held job whose requeue, or a replaced run whose end, failed or still waits its turn. */
export type HeldJob = {
  key: string;
  org: string;
  /** The run a release replacement must not end before this job's sandbox is stopped. */
  execution?: string | undefined;
  scope?: ReportScope | undefined;
  trial?: string | undefined;
  /** Resolves true when the job was reset. */
  run: () => Promise<unknown>;
};

/** State one controller process shares between its coordination loop, jobs and metrics. */
export type ControllerLoop = {
  config: ExecutionControllerConfig;
  pool: Database;
  store: ObjectStore;
  shutdown: AbortController;
  runtimeManifest: Awaited<ReturnType<typeof verifyControllerRuntime>>;
  retryAfter: Map<string, number>;
  /** Executions earlier passes listed and claimed no review of; empty again after the last page. */
  reviewsPassedOver: string[];
  /** Capture or recovery failures per attempt directory since the first; reset by a controller restart. */
  captureFailures: Map<string, { count: number; since: number }>;
  /** Failed materializations per execution; reset by a controller restart. */
  materializationFailures: Map<string, number>;
  /** Failed starts per attempt directory; reset by a controller restart. */
  startFailures: Map<string, number>;
  /** Failed attempts per saved action, automatic review or report; reset by a controller restart. */
  automaticReviewFailures: Map<string, number>;
  active: Map<string, Promise<void>>;
  control: Map<string, Promise<void>>;
  /** The attempt directories being captured now. */
  captures: Set<string>;
  scopes: Map<string, { scope: ControllerScope; runtimeUnit: string | null | undefined }>;
  activeTrials: number;
  parentActions: Set<string>;
  parentJobs: Map<string, Promise<void>>;
  /** Set once the jobs this controller held before a restart are requeued. */
  ownAttemptsRequeued: boolean;
  /** Set once every parent job this controller held before a restart was listed. */
  ownJobsRequeued: boolean;
  /** Held jobs to retry in the background, by key; none of them is claimed while it waits here. */
  waitingJobs: Map<string, HeldJob>;
  recoveryAfter: Pick<ControllerScope, 'execution_id' | 'trial_id' | 'attempt'> | undefined;
  /** Set once a pass finds no execution pinned to a release this image lacks. */
  replacedReleasesSettled: boolean;
  counts: Awaited<ReturnType<typeof readControllerCounts>>;
  analysisOldestWaitingSeconds: number;
  observedAt: number;
  /** When the last coordination pass finished without error; the health check reads it. */
  lastPassAt?: number;
  countRetryAt: number;
  countsHealthy: boolean;
  countJob: Promise<void> | undefined;
  running: () => boolean;
  report: (error: unknown, scope?: ReportScope, trial?: string) => Promise<void>;
};
