import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ControllerScope } from '@malm/eval-contracts';
import { errorCode } from '@malm/os-compat';
import { boundCaptureFailures, boundRecoveryFailures } from './capture/failure.ts';
import { captureControllerAttempt } from './capture/main.ts';
import { releaseControllerCapture, resumeControllerRelease } from './capture/release.ts';
import { startControllerJob } from './jobs.ts';
import type { ControllerLoop } from './loop-state.ts';
import { savingBound, withControllerAttempt } from './ownership.ts';
import { recoverControllerAttempt } from './recovery.ts';
import { retainedControllerRuntime } from './release.ts';
import { controllerAttemptDirectory } from './runtime.ts';
import { measureControllerPhase, observeControllerPhase } from './telemetry.ts';
import { pendingControllerRecoveries } from './work.ts';
import { controllerLogger } from '../../../observability/logger.ts';

const finalizeControllerAttempt = async (loop: ControllerLoop, scope: ControllerScope) => {
  const { config, pool, store, shutdown } = loop;
  if (await resumeControllerRelease(config, { pool, store, scope }, shutdown.signal)) {
    return;
  }
  const started = await withControllerAttempt(pool, scope, (_client, row) =>
    Promise.resolve(row.task_may_have_started),
  );
  if (!started) {
    await boundRecoveryFailures(loop, scope, () => recoverControllerAttempt(loop, scope));
    return;
  }
  const directory = controllerAttemptDirectory(config, scope);
  // Slow object storage must not pile captures up; the other recoveries here are never held back.
  if (loop.captures.size >= savingBound) {
    return;
  }
  loop.captures.add(directory);
  try {
    await captureAndRelease(loop, scope, directory);
  } finally {
    loop.captures.delete(directory);
  }
};

const captureAndRelease = async (
  loop: ControllerLoop,
  scope: ControllerScope,
  directory: string,
) => {
  const { config, pool, store, shutdown } = loop;
  const retained = await retainedControllerRuntime(
    config,
    controllerAttemptDirectory(config, scope),
  );
  const outcomeAt = await stat(join(directory, 'outcome.json'))
    .then((value) => value.mtimeMs)
    .catch(() => null);
  if (outcomeAt !== null) {
    observeControllerPhase('capture_queue', Math.max(0, Date.now() - outcomeAt) / 1000, { scope });
  }
  const captured = await boundCaptureFailures(loop, scope, () =>
    captureControllerAttempt(retained, { pool, store, scope }, shutdown.signal),
  );
  if (!captured) {
    return;
  }
  await measureControllerPhase(
    'release',
    () => releaseControllerCapture(retained, { pool, store, scope }, shutdown.signal),
    scope,
  );
};

/** Start one finalization or release recovery per pass, paging through recoverable attempts. */
export const resumePendingRecoveries = async (loop: ControllerLoop) => {
  const { config, pool, store, shutdown, control, scopes, retryAfter, waitingJobs } = loop;
  const recoveries = await pendingControllerRecoveries(
    pool,
    config.CONTROLLER_ID,
    loop.recoveryAfter,
  );
  let next = recoveries.length === 32 ? recoveries.at(-1) : undefined;
  for (const scope of recoveries) {
    const directory = controllerAttemptDirectory(config, scope);
    // A waiting one reruns from the start; here it could end as never launched.
    if (scopes.has(directory) || retryAfter.has(directory) || waitingJobs.has(directory)) {
      continue;
    }
    const entries = await readdir(directory).catch((error): string[] => {
      if (errorCode(error) === 'ENOENT') {
        return [];
      }
      throw error;
    });
    if (entries.includes('outcome.json')) {
      startControllerJob(loop, {
        jobs: control,
        members: [scope],
        work: async () => {
          await finalizeControllerAttempt(loop, scope);
        },
      });
      next = scope;
      break;
    }
    startControllerJob(loop, {
      jobs: control,
      members: [scope],
      work: async () => {
        const released = await resumeControllerRelease(
          config,
          { pool, store, scope },
          shutdown.signal,
        );
        const recover = () => recoverControllerAttempt(loop, scope);
        // A started task ends only through capture, after its pod is proven stopped.
        const settle = async () => {
          const started = await withControllerAttempt(pool, scope, (_client, row) =>
            Promise.resolve(row.task_may_have_started),
          );
          return started ? await recover() : await boundRecoveryFailures(loop, scope, recover);
        };
        const outcome = released ? 'release-acknowledged' : await settle();
        controllerLogger.info({
          event: 'controller_capture_pending',
          outcome,
          organization_id: scope.org_id,
          execution_id: scope.execution_id,
          trial_id: scope.trial_id,
        });
      },
    });
    next = scope;
    break;
  }
  loop.recoveryAfter = next;
};
