import { setTimeout as delay } from 'node:timers/promises';
import { ApiError } from '@malm/contracts';
import {
  readOwnedAnalysis,
  finishAnalysis,
  analysisOrganizationLive,
  analysisExecutionCancelled,
  readyAnalysisBlocked,
  analysisReadyCancelledMessage,
} from '../controller.ts';
import { runAnalyst } from './launch.ts';
import { prepareAnalysis, type PreparedAnalysis } from './prepare.ts';
import { openAnalysisJob, currentAnalysis, type AnalysisRequest, type AnalysisJob } from './job.ts';
import { publishAnalysis, settleAnalysisFailure, settleUnstartedAnalysis } from './settle.ts';
import { controllerHostProof } from '../../executions/controller/runtime/host-proof.ts';

/** Watch the claim; stop the work when the row is cancelled or its organization is gone. */
const watchAnalysis = (job: AnalysisJob) =>
  (async () => {
    while (!job.heartbeatSignal.aborted) {
      await delay(10000, undefined, { signal: job.heartbeatSignal });
      const live = await readOwnedAnalysis(job.pool, job.scope)
        .then(
          (owned) => !owned.cancel_requested_at && analysisOrganizationLive(job.pool, job.scope),
        )
        .catch((error: unknown) => !(error instanceof ApiError)); // a database blip keeps the analysis running
      if (!live) {
        job.lifetime.abort();
      }
    }
  })().catch(() => {
    job.lifetime.abort();
  });

/** A ready-source analysis is cancelled with its execution before its analyst starts. */
const readyAnalysisCancelled = async (job: AnalysisJob, { observed }: PreparedAnalysis) => {
  if (
    'kind' in observed.source &&
    readyAnalysisBlocked(observed.source, await analysisExecutionCancelled(job.pool, job.scope))
  ) {
    await finishAnalysis(job.pool, job.scope, {
      status: 'cancelled',
      message: analysisReadyCancelledMessage,
    });
    return true;
  }
  return false;
};

const driveAnalysis = async (job: AnalysisJob) => {
  const observed = await currentAnalysis(job);
  if (observed.cancel_requested_at) {
    await settleUnstartedAnalysis(job, {
      status: 'cancelled',
      message: 'Analysis cancelled before model launch.',
    });
    return false;
  }
  controllerHostProof(job.config, { mode: job.sandboxMode, unit: job.unit });
  // A shutdown before the analyst launches must not prepare or start a model session; the next
  // start reruns the claimed row.
  if (job.shutdown.aborted) {
    return false;
  }
  const prepared = await prepareAnalysis(job, observed);
  if (await readyAnalysisCancelled(job, prepared)) {
    return false;
  }
  return (await publishAnalysis(job, await runAnalyst(job, prepared))) === 'error';
};

/**
 * Analysis owns its queue, nonce and output; source execution heads and grades are read-only.
 * Resolves true when the analysis settled in error; a cancelled or shut-down run is not a failure.
 */
export const runControllerAnalysis = async (request: AnalysisRequest) => {
  const job = await openAnalysisJob(request);
  const heartbeat = watchAnalysis(job);
  try {
    return await driveAnalysis(job);
  } catch (error) {
    await settleAnalysisFailure(job, error);
    throw error;
  } finally {
    job.lifetime.abort();
    job.heartbeatLifetime.abort();
    await heartbeat;
  }
};
