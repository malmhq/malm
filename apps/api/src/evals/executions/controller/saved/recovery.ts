import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { reclaimTreeFromRuntime } from '../runtime-directory.ts';
import { captureSavedReviewer } from '../reviewers/capture.ts';
import { stopSavedReviewer } from '../reviewers/runtime.ts';
import { savedReviewerOwner } from './reviewer-owner.ts';
import { savedOutput, type SavedReviewer, type SavedTrialSite } from './context.ts';

/** The offline attempt to adopt or start: at most one may hold a finished checkpoint. */
const recoveryTarget = async (directory: string) => {
  const attempts = await readdir(directory, { withFileTypes: true });
  const previous = attempts.filter(
    (item) => item.isDirectory() && /^recovery-[a-f0-9-]{36}$/u.test(item.name),
  );
  let completed: string | undefined;
  for (const item of previous) {
    // A crashed recovery child may still own this attempt directory.
    await reclaimTreeFromRuntime(join(directory, item.name));
    if (!(await savedOutput(join(directory, item.name)))) {
      continue;
    }
    if (completed) {
      throw new Error('More than one recovered reviewer checkpoint needs inspection.');
    }
    completed = join(directory, item.name);
  }
  if (!completed && previous.length >= 64) {
    throw new Error('Offline reviewer recovery exhausted its retained spool allowance.');
  }
  return completed ?? join(directory, 'recovery-' + randomUUID());
};

/**
 * Stop a reviewer a started trial launched. When it left no output, capture it and point the
 * trial at an offline attempt.
 */
export const inspectLaunchedReviewer = async (site: SavedTrialSite, reviewer: SavedReviewer) => {
  const { run, trial } = site;
  await stopSavedReviewer(
    { config: run.runtime, owner: savedReviewerOwner(run.pool), scope: run.scope },
    { trial: trial.trial_id, reviewer },
  );
  // The stopped reviewer owned this tree; reclaim it before inspecting
  // the output it left behind.
  await reclaimTreeFromRuntime(site.target);
  if (await savedOutput(site.target)) {
    return;
  }
  site.recovery = await captureSavedReviewer(run.runtime, reviewer, site.directory);
  site.target = await recoveryTarget(site.directory);
};

/** A controller-local reviewer has no sandbox to recover; nothing is replayed. */
