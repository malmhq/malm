import {
  controllerSavedTrialCheckpointSchema,
  controllerActionClaimSchema,
  savedCheckpointLimits,
} from '@malm/eval-contracts';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import type { z } from 'zod';
import { apiClientError, requestApiJson } from '../../client.ts';
import { jsonHash } from '../setup/definition.ts';
import type { ControllerDownloadExecution, ControllerResultEntry } from './controller.ts';

type SavedCheckpoint = z.infer<typeof controllerSavedTrialCheckpointSchema>;

type SavedGradingTrial = {
  grading: NonNullable<ControllerResultEntry['grading_revision']>;
  savedRoot: string;
  nativeHash: string;
};

const savedSourceDiffers = (revised: SavedCheckpoint, nativeHash: string) =>
  jsonHash(revised.source) !== nativeHash || revised.source_checkpoint.sha256 !== nativeHash;

/** Read a trial's saved grading checkpoint and prove it revises the indexed original. */
export const readSavedCheckpoint = async (
  run: ControllerDownloadExecution,
  trial: SavedGradingTrial,
) => {
  const { grading, savedRoot, nativeHash } = trial;
  const revised = await requestApiJson(
    {
      origin: run.context.account.origin,
      key: run.context.account.key,
      path: `${savedRoot}/checkpoint`,
    },
    controllerSavedTrialCheckpointSchema,
    { maxBytes: savedCheckpointLimits.metadata, timeoutMs: null, signal: run.signal },
  );
  const encoded = canonicalJson(toJsonValue(revised));
  const grade = revised.attempt.grade;
  if (
    !grade ||
    encoded.hash !== grading.checkpoint.sha256 ||
    encoded.bytes.length !== grading.checkpoint.bytes ||
    jsonHash(controllerActionClaimSchema.strip().parse(revised)) !==
      jsonHash(controllerActionClaimSchema.strip().parse(grading)) ||
    savedSourceDiffers(revised, nativeHash) ||
    revised.files.find((f) => f.path === grade)?.sha256 !== grading.grade_sha256
  ) {
    throw apiClientError(
      'RESULT_SCOPE_INVALID',
      'Saved grading differs from the acknowledged parent and original trial.',
    );
  }
  return { revised, hash: encoded.hash, grade };
};

/**
 * A saved checkpoint keeps every captured file, including the grade and report written before
 * the review. Those two are replaced by the saved grade; the traces beside the report are not.
 */
export const isSupersededFile = (revised: SavedCheckpoint, path: string) =>
  (path === revised.source.attempts[0]?.grade && path !== revised.attempt.grade) ||
  (path.startsWith('results/') && !path.includes('/traces/'));
