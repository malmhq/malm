import { mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { InvariantError, sha256 } from '@malm/contracts';
import { controllerSavedIdentity } from '@malm/eval-contracts';
import type { Database } from '../../../../database/connection.ts';
import { readControllerSavedWork, finishControllerSavedAction } from '../actions/saved.ts';
import { closeControllerSavedGrade } from '../actions/saved-grade.ts';
import { checkControllerAction } from '../actions/ownership.ts';
import { checkAutomaticReview } from '../actions/automatic-judge.ts';
import { pinnedControllerRuntime } from '../release.ts';
import { isUnrecoverableControllerError } from '../diagnostics.ts';
import { controllerHostProof } from '../runtime/host-proof.ts';
import { readControllerSandboxRoute } from '../sandbox/selection.ts';
import { runSavedReviewers } from './parallel.ts';
import {
  assertPrivateDirectory,
  type SavedAction,
  type SavedHost,
  type SavedActionContext,
  type SavedWork,
} from './context.ts';
import { runSavedTrial } from './trial.ts';

const savedTrialUnit = (action: SavedAction) => (trial: string) => {
  const unit = controllerSavedIdentity(action).unit;
  return action.resources.concurrency > 1
    ? unit + '-' + sha256(Buffer.from(trial)).slice(0, 32)
    : unit;
};

/**
 * Close an automatic review whose attempts ran out as failed, so its execution can report:
 * every trial still open closes failed (or cancelled), then the action finishes.
 */
export const closeExhaustedAutomaticReview = async (pool: Database, action: SavedAction) => {
  const { scope } = action;
  const work = await readControllerSavedWork(pool, scope, action.automatic_trial_id);
  for (const trial of work.trials) {
    await closeControllerSavedGrade(
      pool,
      { scope, trial: trial.trial_id },
      work.cancelled ? 'cancelled' : 'failed',
    );
  }
  await finishControllerSavedAction(pool, { scope, trial: action.automatic_trial_id });
};

/** Pin the sealed release; a release that is gone for good closes the action first. */
const pinSavedRuntime = async (host: SavedHost, action: SavedAction) => {
  try {
    return await pinnedControllerRuntime(host.config, action.artifact_sha256);
  } catch (error) {
    if (isUnrecoverableControllerError(error)) {
      await closeExhaustedAutomaticReview(host.pool, action);
    }
    throw error;
  }
};

/** Check the action every 15 s; a refused check aborts the work signal. */
const keepLease = (run: Omit<SavedActionContext, 'reviewing'>, lifetime: AbortController) =>
  (async () => {
    const { pool, scope, action } = run;
    while (!run.workSignal.aborted) {
      await delay(15000, undefined, { signal: run.workSignal });
      const renewed = action.automatic_trial_id
        ? await checkAutomaticReview(pool, scope, action.automatic_trial_id)
        : await checkControllerAction(pool, scope);
      if (!renewed) {
        lifetime.abort();
      }
    }
  })().catch(() => {
    lifetime.abort();
  });

/** Run the queued trials and finish the action. */
const runSavedTrials = async (run: SavedActionContext, work: SavedWork, concurrency: number) => {
  const queued = work.trials.filter((trial) => trial.state === 'queued');
  const runTrial = (trial: SavedWork['trials'][number]) => runSavedTrial(run, trial);
  if (run.parallel) {
    await runSavedReviewers(
      queued,
      { concurrency: Math.max(1, concurrency), signal: run.signal },
      runTrial,
    );
  } else {
    for (const trial of queued) {
      await runTrial(trial);
    }
  }
  if (run.action.automatic_trial_id) {
    await rm(join(run.root, run.action.automatic_trial_id), { recursive: true, force: true });
  }
  await finishControllerSavedAction(run.pool, {
    scope: run.scope,
    trial: run.action.automatic_trial_id,
  });
};

/** Grade or review the action's queued trials from the start; a restart reruns them. */
export const runControllerSaved = async (
  host: SavedHost,
  action: SavedAction,
  control: { signal: AbortSignal; concurrency?: number },
) => {
  const { runtime, manifest: release } = await pinSavedRuntime(host, action);
  if (!release.files['dist/controller-grade.js']) {
    throw new InvariantError('This saved action requires its original sealed grading runtime.');
  }
  const root = join(
    host.config.CONTROLLER_STATE_DIRECTORY,
    'saved',
    controllerSavedIdentity(action).id,
  );
  await mkdir(root, { mode: 0o750, recursive: true });
  for (const path of [dirname(root), root]) {
    await assertPrivateDirectory(
      path,
      'Saved work requires its private installed controller directories.',
    );
  }
  const lifetime = new AbortController();
  // The mode is this controller's own container; a provider org adds the sandbox its trials use.
  const route = await readControllerSandboxRoute(host.pool, action.scope.org_id);
  const sandboxMode = route.mode;
  const run = {
    ...host,
    action,
    scope: action.scope,
    runtime,
    root,
    parallel: action.resources.concurrency > 1,
    signal: control.signal,
    workSignal: AbortSignal.any([control.signal, lifetime.signal]),
    trialUnit: savedTrialUnit(action),
    sandboxMode,
    sandboxProvider: route.provider,
    sandboxHeaderProxy: route.headerProxy,
    confirm: (unit: string) => controllerHostProof(host.config, { mode: sandboxMode, unit }),
  };
  const heartbeat = keepLease(run, lifetime);
  try {
    const work = await readControllerSavedWork(host.pool, action.scope, action.automatic_trial_id);
    if (work.judging && !release.files['dist/controller-judge.js']) {
      throw new InvariantError('Saved judging requires its original sealed reviewer runtime.');
    }
    if (work.controller_action.state === 'finished') {
      return;
    }
    const concurrency = control.concurrency ?? action.resources.concurrency;
    await runSavedTrials({ ...run, reviewing: work.judging }, work, concurrency);
  } finally {
    lifetime.abort();
    await heartbeat;
  }
};
