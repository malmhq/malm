import {
  analysisControllerScope,
  analysisReaderInstalled,
  claimAnalysis,
  pendingAnalyses,
  refuseUnsupportedReadyAnalysis,
} from '../../analysis/controller.ts';
import { runControllerAnalysis } from '../../analysis/controller/main.ts';
import type { ControllerLoop } from './loop-state.ts';
import { measureControllerExecution } from './telemetry.ts';

/** Claim one pending analysis and start its job; false when it is busy, backing off or taken. */
const claimAndStartAnalysis = async (
  loop: ControllerLoop,
  pending: Awaited<ReturnType<typeof pendingAnalyses>>[number],
) => {
  const {
    config,
    pool,
    store,
    shutdown,
    parentActions,
    parentJobs,
    retryAfter,
    report,
    waitingJobs,
  } = loop;
  const key = 'analysis:' + pending.id;
  if (parentJobs.has(key) || retryAfter.has(key) || waitingJobs.has(key)) {
    return false;
  }
  const claimed = await claimAnalysis(pool, pending, {
    controllerId: config.CONTROLLER_ID,
    artifact: config.CONTROLLER_RUNTIME_SHA256,
  });
  if (!claimed) {
    return false;
  }
  const scope = analysisControllerScope(claimed, config.CONTROLLER_ID);
  parentActions.add(key);
  const job = measureControllerExecution(
    'analysis',
    () =>
      runControllerAnalysis({
        config,
        pool,
        store,
        row: claimed,
        signal: shutdown.signal,
        shutdown: shutdown.signal,
      }),
    scope,
  )
    .then(() => undefined)
    .catch((error: unknown) => report(error, scope))
    .finally(() => {
      parentJobs.delete(key);
      parentActions.delete(key);
      retryAfter.set(key, Date.now() + 10000);
    });
  parentJobs.set(key, job);
  return true;
};

/** Start at most one analysis when the runtime ships the analyst. */
export const startNextAnalysis = async (loop: ControllerLoop) => {
  const { pool, runtimeManifest } = loop;
  if (runtimeManifest.files['dist/controller-analysis.js']) {
    for (const pending of await pendingAnalyses(pool)) {
      if ('kind' in pending.source && !analysisReaderInstalled(runtimeManifest, 'ready')) {
        // Settle once without a lease or grant; never let an incapable reader claim it.
        await refuseUnsupportedReadyAnalysis(pool, pending);
        continue;
      }
      if (await claimAndStartAnalysis(loop, pending)) {
        break;
      }
    }
  }
};
