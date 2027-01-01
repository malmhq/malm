import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';
import type { ObjectStore } from '@malm/object-storage';
import type { controllerExecutionActionSchema } from '@malm/eval-contracts';
import type { Database } from '../../../../database/connection.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import type { readControllerSavedWork } from '../actions/saved.ts';
import { closeControllerSavedGrade, commitControllerSavedGrade } from '../actions/saved-grade.ts';
import type { controllerHostProof } from '../runtime/host-proof.ts';
import type { ControllerSandboxMode } from '../sandbox/selection.ts';
import { InvariantError } from '@malm/contracts';

export type SavedHost = { config: ExecutionControllerConfig; pool: Database; store: ObjectStore };
export type SavedAction = z.infer<typeof controllerExecutionActionSchema>;
export type SavedWork = Awaited<ReturnType<typeof readControllerSavedWork>>;
export type SavedTrialRow = SavedWork['trials'][number];

/** What every step of one saved action shares. */
export type SavedActionContext = SavedHost & {
  action: SavedAction;
  scope: SavedAction['scope'];
  /** The pinned release's runtime configuration. */
  runtime: ExecutionControllerConfig;
  root: string;
  reviewing: boolean;
  parallel: boolean;
  /** The shutdown signal. */
  signal: AbortSignal;
  /** Aborts on shutdown or when the action may not go on. */
  workSignal: AbortSignal;
  trialUnit: (trial: string) => string;
  /** Trials closed as failed (not cancelled) without a grade; the action still finishes. */
  failedTrials: Set<string>;
  /** The organization's sandbox route captured when the action started. */
  sandboxMode: ControllerSandboxMode;
  /** The provider a review runs in; null when its sandbox has no header proxy. */
  sandboxProvider: string | null;
  /** Whether the sandbox's header proxy keeps an API key outside it. */
  sandboxHeaderProxy: boolean;
  /** Every site proves its child stopped and retires orphans a crash left behind. */
  confirm: (unit: string) => ReturnType<typeof controllerHostProof>;
};

/** One trial of a saved action, with the work read when the trial started. */
export type SavedTrialBase = {
  run: SavedActionContext;
  trial: SavedTrialRow;
  work: SavedWork;
  unit: string;
  directory: string;
};

/** A trial about to run: `target` is the tree its grading child works in. */
export type SavedTrialSite = SavedTrialBase & { target: string };

/** Refuse a state directory the runtime could redirect or write. */
export const assertPrivateDirectory = async (path: string, message: string) => {
  const info = await lstat(path);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    info.uid !== 0 ||
    info.gid !== 2000 ||
    info.mode & 0o027
  ) {
    throw new InvariantError(message);
  }
};

/** The checkpoint a grading child left in `directory`, or null when it left none. */
export const savedOutput = (directory: string) =>
  lstat(join(directory, 'saved-grading.json')).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') {
      throw error;
    }
    return null;
  });

export const closeSavedTrial = (
  run: Pick<SavedActionContext, 'pool' | 'scope' | 'failedTrials'>,
  trial: string,
  cancelled: boolean,
) => {
  if (!cancelled) {
    run.failedTrials.add(trial);
  }
  return closeControllerSavedGrade(
    run.pool,
    { scope: run.scope, trial },
    cancelled ? 'cancelled' : 'failed',
  );
};

export const recordSavedGrade = (
  base: SavedTrialBase,
  head: Parameters<typeof commitControllerSavedGrade>[2],
) => commitControllerSavedGrade(base.run.pool, base.run.scope, head);
