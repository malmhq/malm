import { EvaluationError } from '../../../../execution/errors.ts';
import { resultsErrors } from '../../../errors.ts';
import { sha256, parseJson } from '@malm/contracts';
import type { z } from 'zod';
import { reader } from '../../../../supervision/capture/files.ts';
import type { Attempt, Capture, Inventory, ReadSource, RetainedFile } from './types.ts';

/** The attempt a capture froze; it must be the one its result entry names. */
export const frozenAttempt = (capture: Capture): Attempt => {
  const attempt = capture.baseline?.attempt ?? capture.source.attempts[0];
  if (
    !attempt ||
    attempt.trial_id !== capture.entry.trial_id ||
    attempt.attempt !== capture.entry.attempt
  ) {
    throw new EvaluationError(resultsErrors.sourceAttemptDiffers());
  }
  return attempt;
};

export const frozenInventory = (capture: Capture): Inventory =>
  capture.baseline?.files ?? capture.source.files;

export const openRetainedFiles = (directory: string): Promise<RetainedFile> =>
  reader(directory, []);

export const inventoryReader =
  (files: RetainedFile, inventory: Inventory): ReadSource =>
  async (path) => {
    const declared = inventory.find((file) => file.path === path);
    const body = declared && (await files.read(path));
    if (!declared || !body || body.length !== declared.bytes || sha256(body) !== declared.sha256) {
      throw new EvaluationError(resultsErrors.sourceBytesDiffer());
    }
    return body;
  };

/** Read an inventory file, parse its JSON and validate it. */
export const readParsed = async <Schema extends z.ZodType>(
  read: ReadSource,
  path: string,
  schema: Schema,
): Promise<z.infer<Schema>> => schema.parse(parseJson((await read(path)).toString('utf8')));
