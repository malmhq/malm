/**
 * Whether an evidence download is complete: every receipt says complete, each
 * trial's inventory has the files a finished trial's checkpoint keeps, and every listed
 * file is on disk at the recorded size. The CLI verifies digests while
 * downloading; this check proves the run kept the evidence it recorded.
 */
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { parseJson } from '@malm/contracts';

import { evidenceReceiptSchema, gradeFileSchema } from './suite.schema.ts';

type Receipt = ReturnType<typeof evidenceReceiptSchema.parse>;

type DownloadedTrial = {
  /** The directory holding this trial's downloaded files. */
  readonly directory: string;
  readonly receipt: Receipt;
};

/** What a finished trial's checkpoint keeps: its record, grade, recovery envelope and public trace. */
export const inventoryProblems = (
  files: readonly { readonly path: string; readonly bytes: number }[],
): readonly string[] => {
  const has = (test: (path: string) => boolean) => files.some((file) => test(file.path));
  const problems: string[] = [];
  if (!has((path) => /^trials\/[^/]+\/attempts\/\d+\/trial\.json$/u.test(path))) {
    problems.push('no trial record');
  }
  if (!has((path) => path.startsWith('grades/'))) {
    problems.push('no grade');
  }
  if (!has((path) => /^trials\/[^/]+\/attempts\/\d+\/recovery\.json$/u.test(path))) {
    problems.push('no recovery envelope');
  }
  if (!has((path) => path.includes('/traces/'))) {
    problems.push('no public trace');
  }
  return problems;
};

const readReceipt = async (directory: string): Promise<DownloadedTrial> => {
  const receipt = evidenceReceiptSchema.parse(
    parseJson(await readFile(join(directory, '.malm-download.json'), 'utf8')),
  );
  return { directory, receipt };
};

/** Every trial directory under the download's `trial-results`, in ordinal order. */
const readDownloadedTrials = async (
  downloadDirectory: string,
): Promise<readonly DownloadedTrial[]> => {
  const root = join(downloadDirectory, 'trial-results');
  if (!existsSync(root)) {
    return [];
  }
  const entries = await readdir(root, { withFileTypes: true });
  const trials: DownloadedTrial[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      trials.push(await readReceipt(join(root, entry.name)));
    }
  }
  return trials;
};

const fileProblem = async (trial: DownloadedTrial, file: { path: string; bytes: number }) => {
  try {
    const observed = await stat(join(trial.directory, file.path));
    return observed.size === file.bytes ? null : `size differs: ${file.path}`;
  } catch {
    return `missing: ${file.path}`;
  }
};

const trialProblems = async (trial: DownloadedTrial): Promise<readonly string[]> => {
  const problems: string[] = [];
  if (!trial.receipt.complete) {
    problems.push('download receipt is incomplete');
  }
  problems.push(...inventoryProblems(trial.receipt.manifest.files));
  for (const file of trial.receipt.manifest.files) {
    const problem = await fileProblem(trial, file);
    if (problem !== null) {
      problems.push(problem);
    }
  }
  return problems;
};

export const inspectDownloadedEvidence = async (
  downloadDirectory: string,
): Promise<readonly string[]> => {
  const trials = await readDownloadedTrials(downloadDirectory);
  if (trials.length === 0) {
    return ['no trial evidence downloaded'];
  }
  const problems: string[] = [];
  for (const trial of trials) {
    problems.push(...(await trialProblems(trial)));
  }
  return problems;
};

/**
 * The grade of each review the independent reviewer made, read from the grade files
 * the download keeps under `trial-results/<n>/grades/`. A pending review has no
 * verdict yet, so only `passed`, `failed` or `ungradable` mean it completed.
 */
export const downloadedReviewGrades = async (
  downloadDirectory: string,
): Promise<readonly string[]> => {
  const grades: string[] = [];
  for (const trial of await readDownloadedTrials(downloadDirectory)) {
    for (const file of trial.receipt.manifest.files) {
      if (/^grades\/.+\.json$/u.test(file.path)) {
        const grade = gradeFileSchema.parse(
          parseJson(await readFile(join(trial.directory, file.path), 'utf8')),
        );
        grades.push(...grade.reviews.map((review) => review.grade));
      }
    }
  }
  return grades;
};
