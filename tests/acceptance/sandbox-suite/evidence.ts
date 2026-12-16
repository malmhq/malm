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

/** Every JSON file in a `grades` directory of a download, whichever trial or grading revision kept it. */
const gradeFiles = async (directory: string): Promise<readonly string[]> => {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await gradeFiles(path)));
    } else if (/[/\\]grades[/\\].+\.json$/u.test(path)) {
      files.push(path);
    }
  }
  return files;
};

/**
 * The grade of each review in the newest grade the download holds. A trial's
 * first grade keeps its review `pending` until the independent reviewer
 * finishes; the reviewer then writes a newer grade, so only the newest counts.
 * `passed`, `failed` and `ungradable` mean the review completed.
 */
export const downloadedReviewGrades = async (
  downloadDirectory: string,
): Promise<readonly string[]> => {
  const grades = await Promise.all(
    (await gradeFiles(downloadDirectory)).map(async (file) =>
      gradeFileSchema.parse(parseJson(await readFile(file, 'utf8'))),
    ),
  );
  const newest = grades.sort((left, right) => right.created_at.localeCompare(left.created_at))[0];
  return newest?.reviews.map((review) => review.grade) ?? [];
};
