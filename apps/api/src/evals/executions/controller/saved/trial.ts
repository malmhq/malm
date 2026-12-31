import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  assertPrivateDirectory,
  closeSavedTrial,
  type SavedActionContext,
  type SavedTrialRow,
  type SavedTrialSite,
} from './context.ts';
import { readControllerSavedWork } from '../actions/saved.ts';
import { launchQueuedTrial, planSavedLaunch, readSavedInputs, type SavedInputs } from './launch.ts';
import { removePlanLogin } from '../plan-login.ts';
import { publishSavedGrade } from './publish.ts';
import { measureControllerExecution } from '../telemetry.ts';

const openTrial = async (
  run: SavedActionContext,
  trial: SavedTrialRow,
  unit: string,
): Promise<SavedTrialSite> => {
  const work = await readControllerSavedWork(run.pool, run.scope, run.action.automatic_trial_id);
  const directory = join(run.root, trial.trial_id);
  await mkdir(directory, { mode: 0o750, recursive: true });
  await assertPrivateDirectory(directory, 'Saved trial directory is redirected or writable.');
  return { run, trial, work, unit, directory, target: join(directory, 'runtime') };
};

/** A queued trial runs only while its execution is live. Returns false once it is closed. */
const admitQueuedTrial = async (site: SavedTrialSite) => {
  const { run, work } = site;
  if (!work.cancelled && work.organization_live) {
    return true;
  }
  run.confirm(site.unit);
  await closeSavedTrial(run, site.trial.trial_id, work.cancelled);
  return false;
};

/** Run the trial's grading child; its staged reviewer login goes when the child ends. */
const launchSavedTrial = async (site: SavedTrialSite, inputs: SavedInputs) => {
  try {
    const launch = await planSavedLaunch(site, inputs);
    return launch && (await launchQueuedTrial(site, inputs, launch));
  } finally {
    await removePlanLogin(site.directory);
  }
};

const gradeSavedTrial = async (run: SavedActionContext, trial: SavedTrialRow) => {
  run.signal.throwIfAborted();
  const site = await openTrial(run, trial, run.trialUnit(trial.trial_id));
  if (!(await admitQueuedTrial(site))) {
    return;
  }
  const inputs = await readSavedInputs(site);
  const launched = await launchSavedTrial(site, inputs);
  if (launched) {
    await publishSavedGrade(site, inputs, launched);
  }
};

/**
 * Grade (or review) one queued trial from the start; a restart reruns it, never resumes it.
 * Only a review is measured, one per trial, so manual and automatic reviews count the same.
 */
export const runSavedTrial = async (run: SavedActionContext, trial: SavedTrialRow) => {
  if (!run.reviewing) {
    await gradeSavedTrial(run, trial);
    return;
  }
  await measureControllerExecution('review', async () => {
    await gradeSavedTrial(run, trial);
    return run.failedTrials.has(trial.trial_id);
  });
};
