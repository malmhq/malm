import { link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { errorCode } from '@malm/os-compat';
import { CliError } from '../../../errors.ts';
import type { Grade } from '@malm/eval-contracts';
import { readLocalJson, writeLocalFile } from '../../files/local.ts';
import { reportPointerSchema } from './results.schema.ts';

export const retainedReportPath = async (
  directory: string,
  files: readonly { path: string }[],
  revision?: string,
) => {
  if (!revision && files.some((file) => file.path === 'results/current.json')) {
    ({ revision } = await readLocalJson(
      join(directory, 'results/current.json'),
      reportPointerSchema,
    ));
  }
  if (!revision) {
    return null;
  }
  const path = `results/revisions/${revision}/report.html`;
  return files.some((file) => file.path === path) ? path : null;
};

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const reportUrl = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export type DownloadReportTrial = {
  scenario: string;
  agent: string;
  repetition: number;
  status: string;
  verdict: string;
  report: string | null;
  evidence: string | null;
  savedGrade: string | null;
  savedReviews?: Grade['reviews'] | undefined;
};

const gradeCell = (trial: DownloadReportTrial) => {
  const grade = trial.savedGrade
    ? `<a href="${reportUrl(trial.savedGrade)}">${escapeHtml(trial.verdict)}</a>`
    : escapeHtml(trial.verdict);
  const reviews = trial.savedReviews?.length
    ? `<details><summary>Independent reviews</summary><ul>${trial.savedReviews.map((review) => `<li><strong>${escapeHtml(review.expectation_id)}</strong> — ${escapeHtml(review.grade)}. ${escapeHtml(review.explanation)}</li>`).join('')}</ul></details>`
    : '';
  return grade + reviews;
};

const linksCell = (trial: DownloadReportTrial) => {
  const reportLink = trial.report ? `<a href="${reportUrl(trial.report)}">Trial report</a> · ` : '';
  const evidenceLink = trial.evidence
    ? `<a href="${reportUrl(trial.evidence)}/">Retained files</a>`
    : 'No native evidence';
  return reportLink + evidenceLink;
};

const trialRow = (trial: DownloadReportTrial) => `<tr>
<th scope="row">${escapeHtml(trial.scenario)}</th><td>${escapeHtml(trial.agent)}</td>
<td>${String(trial.repetition)}</td><td>${escapeHtml(trial.status)}</td><td>${gradeCell(trial)}</td>
<td>${linksCell(trial)}</td></tr>`;

const trialTable = (trials: DownloadReportTrial[]) => `<table><caption>Selected trials</caption>
<thead><tr><th scope="col">Scenario</th><th scope="col">Agent and model</th><th scope="col">Repeat</th><th scope="col">Task status</th><th scope="col">Grade</th><th scope="col">Report and evidence</th></tr></thead>
<tbody>${trials.map(trialRow).join('')}</tbody></table>`;

/** The one trial report to redirect to, or null when the page lists several trials. */
const singleReport = (selection: DownloadReportTrial[] | string) => {
  if (typeof selection === 'string') {
    return selection;
  }
  const [first] = selection;
  return selection.length === 1 && !first?.savedGrade ? first?.report : null;
};

const hasReportDetails = (trials: DownloadReportTrial[]) =>
  Boolean(trials[0]?.savedGrade) || (trials.length > 1 && trials.some((trial) => trial.evidence));

export type DownloadReport = {
  name: string;
  selection: DownloadReportTrial[] | string;
  hasSummary: boolean;
};

/** Move the run's report aside for the download report, never over a file already there. */
export const keepSummary = async (output: string) => {
  const summaryPath = 'execution-summary.html';
  const report = join(output, 'report.html');
  await link(report, join(output, summaryPath)).catch((error: unknown) => {
    throw errorCode(error) === 'EEXIST'
      ? new CliError({
          code: 'DOWNLOAD_INCOMPLETE',
          message: `${summaryPath} already exists in the download folder, so it was not overwritten.`,
          hint: 'Retry with a new or empty output directory. No cloud execution was changed.',
        })
      : error;
  });
  await unlink(report);
  return summaryPath;
};

export const writeDownloadReport = async (output: string, request: DownloadReport) => {
  const { name, selection, hasSummary } = request;
  const trials = typeof selection === 'string' ? [] : selection;
  const single = singleReport(selection);
  if (!single && !hasReportDetails(trials)) {
    return;
  }
  const summaryPath = hasSummary ? await keepSummary(output) : null;
  const report = join(output, 'report.html');
  const title = escapeHtml(name);
  const redirect = single ? `<meta http-equiv="refresh" content="0;url=${reportUrl(single)}">` : '';
  const content = single
    ? `<p><a href="${reportUrl(single)}">Open the trial report</a></p>`
    : trialTable(trials);
  await writeLocalFile(
    report,
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${redirect}
<title>${title} | Malm evaluation report</title>
<style>body{font:1rem system-ui,sans-serif;margin:2rem;color-scheme:light dark}table{border-collapse:collapse;text-align:left}caption{text-align:left;margin-bottom:1rem}th,td{padding:.6rem;border-bottom:1px solid GrayText;vertical-align:top}</style>
</head><body><main><h1>${title}</h1>${content}</main></body></html>
`,
    true,
  );
  return summaryPath;
};
