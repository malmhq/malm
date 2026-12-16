import { join, dirname, relative } from 'node:path';
import { parseJson, sha256 } from '@malm/contracts';
import type { z } from 'zod';
import type { controllerSavedRuntimeInvocationSchema } from '@malm/eval-contracts';
import {
  automaticReviewStateSchema,
  reviewAttemptSchema,
  runRecordSchema,
  trialRecordSchema,
} from '@malm/eval-contracts';
import type { reader } from '../../supervision/capture/files.ts';
import { readPlanLoginSecrets } from '../review/credentials.ts';
import { addControllerObservationCopies } from './observation-copies.ts';
import { EvaluationError } from '../errors.ts';
import { childFailures } from './errors.ts';

export type Input = z.infer<typeof controllerSavedRuntimeInvocationSchema>;
export type Source = Awaited<ReturnType<typeof reader>>;
export type FileEntry = { path: string; sha256: string; bytes: number };

const oneMiB = 1024 ** 2;

const keepReviewFiles = async (source: Source, reviewPath: string, keep: Set<string>) => {
  keep.add(reviewPath);
  const body = await source.read(reviewPath);
  if (!body || body.length > oneMiB) {
    throw new EvaluationError(childFailures.savedReviewMetadataInvalid);
  }
  const record = reviewAttemptSchema.parse(parseJson(body.toString('utf8')));
  if (record.raw_output !== 'raw-output.txt' || record.logs !== 'reviewer.log') {
    throw new EvaluationError(childFailures.savedReviewPathsDiffer);
  }
  for (const file of [
    'prompt.md',
    'schema.json',
    record.raw_output,
    record.logs,
    ...(record.usage['session_usage'] === 'session-usage.json' ? ['session-usage.json'] : []),
  ]) {
    keep.add(join(dirname(reviewPath), file));
  }
};

export const keepReviewState = async (
  source: Source,
  reviewStatePath: string,
  keep: Set<string>,
) => {
  keep.add(reviewStatePath);
  const bytes = await source.read(reviewStatePath);
  if (!bytes || bytes.length > oneMiB) {
    throw new EvaluationError(childFailures.savedReviewStateInvalid);
  }
  const state = automaticReviewStateSchema.parse(parseJson(bytes.toString('utf8')));
  for (const review of state.reviews) {
    if (review.path) {
      await keepReviewFiles(source, review.path, keep);
    }
  }
  return state.snapshot?.path;
};

export const copyObservation = async (
  source: Source,
  files: Map<string, FileEntry>,
  records: { execution: { path: string }; trial: { path: string }; snapshotPath: string },
) => {
  const [executionBytes, trialBytes] = await Promise.all([
    source.read(records.execution.path),
    source.read(records.trial.path),
  ]);
  if (!executionBytes || !trialBytes) {
    throw new EvaluationError(childFailures.savedGradingRecordsInvalid);
  }
  const executionRecord = runRecordSchema.parse(parseJson(executionBytes.toString('utf8')));
  const trialRecordValue = trialRecordSchema.parse(parseJson(trialBytes.toString('utf8')));
  await addControllerObservationCopies(source, files, {
    snapshotPath: records.snapshotPath,
    config: executionRecord.config,
    scenarioId: trialRecordValue.scenario_id,
  });
};

const carriesSecret = (body: Buffer, input: Input, loginSecrets: string[]) =>
  input.protocol === 'controller_saved_judge_v1' &&
  (body.includes(Buffer.from(input.model_nonce)) ||
    (input.model_key && body.includes(Buffer.from(input.model_key))) ||
    loginSecrets.some((secret) => body.includes(Buffer.from(secret))));

export const addKeptFiles = async (
  source: Source,
  { files, keep, input }: { files: Map<string, FileEntry>; keep: Set<string>; input: Input },
) => {
  const loginSecrets = await readPlanLoginSecrets(
    'plan_login_file' in input ? input.plan_login_file : undefined,
  );
  for (const path of keep) {
    const body = await source.read(path);
    if (!body || body.length > 64 * oneMiB || carriesSecret(body, input, loginSecrets)) {
      throw new EvaluationError(childFailures.savedReviewEvidenceInvalid);
    }
    files.set(path, { path, sha256: sha256(body), bytes: body.length });
  }
};

export const assertFilesUnchanged = async (source: Source, files: FileEntry[]) => {
  for (const file of files) {
    const body = await source.read(file.path);
    if (!body || body.length !== file.bytes || sha256(body) !== file.sha256) {
      throw new EvaluationError(childFailures.savedGradingSourceChanged);
    }
  }
};

export const singleRevision = <T extends { path: string }>(
  revisions: T[],
  directory: string,
  gradePath: string,
) => {
  const revision = revisions[0];
  if (revisions.length !== 1 || !revision || relative(directory, revision.path) !== gradePath) {
    throw new EvaluationError(childFailures.savedGradeAllocationDiffers);
  }
  return revision;
};

export const sealedGrade = async (source: Source, gradePath: string, expectedSha256: string) => {
  const bytes = await source.read(gradePath);
  if (!bytes || bytes.length > oneMiB || sha256(bytes) !== expectedSha256) {
    throw new EvaluationError(childFailures.savedGradeChanged);
  }
  return { path: gradePath, sha256: expectedSha256, bytes: bytes.length };
};
