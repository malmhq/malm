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
import { launchQueuedTrial, planSavedLaunch, readSavedInputs } from './launch.ts';
import { publishSavedGrade } from './publish.ts';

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

/** Grade (or review) one queued trial from the start; a restart reruns it, never resumes it. */
export const runSavedTrial = async (run: SavedActionContext, trial: SavedTrialRow) => {
  run.signal.throwIfAborted();
  const site = await openTrial(run, trial, run.trialUnit(trial.trial_id));
  if (!(await admitQueuedTrial(site))) {
    return;
  }
  const inputs = await readSavedInputs(site);
  const launch = await planSavedLaunch(site, inputs);
  if (launch && (await launchQueuedTrial(site, inputs, launch))) {
    await publishSavedGrade(site, inputs);
  }
};
