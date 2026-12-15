import { join } from 'node:path';
import { toJsonValue } from '@malm/contracts';
import {
  analysisCheckpointSchema,
  analysisStatusViewSchema,
  type executionSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { apiClientError, readApiJson } from '../../client.ts';
import type { loadAccount } from '../../account.ts';
import { writeLocalJson } from '../../files/local.ts';
import { jsonHash } from '../setup/definition.ts';
import { writeArtifact } from './transfer.ts';

type Account = Awaited<ReturnType<typeof loadAccount>>;
type Analysis = NonNullable<z.infer<typeof executionSchema>['analysis']>;

/** The analysis whose report to read: the latest if it completed, else the last that did. */
export const reportAnalysisId = (analysis: Analysis | null | undefined) =>
  analysis ? (analysis.state === 'completed' ? analysis.id : analysis.last_success_id) : null;

const analysisPath = (account: Account, id: string) =>
  `/v1/orgs/${account.identity.organization.id}/analyses/${id}`;

/** The analysis status with its browser view link, checked against the execution it belongs to. */
export const readAnalysisReport = async (
  account: Account,
  { execution, id }: { execution: string; id: string },
  signal: AbortSignal,
) => {
  const status = await readApiJson(
    account.origin,
    account.key,
    analysisPath(account, id),
    analysisStatusViewSchema,
    65536,
    signal,
    { 'malm-analysis-view': '1' },
  );
  if (status.id !== id || status.execution_id !== execution) {
    throw apiClientError(
      'ANALYSIS_SCOPE_INVALID',
      'The analysis status belongs to another execution.',
    );
  }
  return status;
};

const checkpointMismatch = () =>
  apiClientError(
    'ANALYSIS_SCOPE_INVALID',
    'The analysis checkpoint differs from its acknowledged request.',
  );

/** Read the analysis checkpoint and prove it is the one its status names. */
export const readAnalysisCheckpoint = async (
  account: Account,
  status: Awaited<ReturnType<typeof readAnalysisReport>>,
  signal: AbortSignal,
) => {
  const manifest = await readApiJson(
    account.origin,
    account.key,
    `${analysisPath(account, status.id)}/checkpoint`,
    analysisCheckpointSchema,
    1024 ** 2,
    signal,
  );
  if (!status.output || !status.released_at) {
    throw checkpointMismatch();
  }
  const matches = [
    jsonHash(manifest) === status.output.sha256,
    manifest.analysis_id === (status.reused_analysis_id ?? status.id),
    manifest.org_id === account.identity.organization.id,
    manifest.evaluation_id === status.evaluation_id,
    manifest.execution_id === status.execution_id,
    manifest.source_sha256 === status.source_sha256,
    manifest.settings_sha256 === status.settings_sha256,
  ];
  if (!matches.every(Boolean)) {
    throw checkpointMismatch();
  }
  return { manifest, checkpointSha256: status.output.sha256 };
};

export const analysisDirectory = 'analysis';

type AnalysisDownload =
  | (Awaited<ReturnType<typeof readAnalysisCheckpoint>> & {
      status: Awaited<ReturnType<typeof readAnalysisReport>>;
    })
  | null;

/** The verified analysis report to save with the evidence; null when none completed. */
export const loadAnalysisDownload = async (
  account: Account,
  execution: z.infer<typeof executionSchema>,
  signal: AbortSignal,
): Promise<AnalysisDownload> => {
  const id = reportAnalysisId(execution.analysis);
  if (!id) {
    return null;
  }
  const status = await readAnalysisReport(account, { execution: execution.id, id }, signal);
  return { status, ...(await readAnalysisCheckpoint(account, status, signal)) };
};

/** Every path the analysis report writes, relative to the download directory. */
export const analysisReportPaths = (report: AnalysisDownload) =>
  report
    ? [...report.manifest.files.map((file) => file.path), 'analysis-checkpoint.json'].map(
        (path) => `${analysisDirectory}/${path}`,
      )
    : [];

/** The receipt and result fields for the analysis report, if any. */
export const analysisDownloadFields = (report: AnalysisDownload) => ({
  ...(report ? { analysis_id: report.status.id } : {}),
});

/** The number of files the analysis report adds to a download. */
export const analysisFileCount = (report: AnalysisDownload) =>
  report ? report.manifest.files.length + 1 : 0;

/** Write the verified analysis report files under `analysis/` of an existing download directory. */
export const writeAnalysisReport = async (
  account: Account,
  report: AnalysisDownload,
  { output, signal }: { output: string; signal: AbortSignal },
) => {
  if (!report) {
    return;
  }
  const { manifest, status } = report;
  for (const [index, file] of manifest.files.entries()) {
    await writeArtifact(
      account,
      `${analysisPath(account, status.id)}/artifacts/${String(index)}`,
      output,
      { ...file, path: `${analysisDirectory}/${file.path}` },
      signal,
    );
  }
  await writeLocalJson(
    join(output, analysisDirectory, 'analysis-checkpoint.json'),
    toJsonValue(manifest),
    true,
  );
};

/** The execution's analysis for a results read, with the link to its report when one completed. */
export const analysisSummary = async (
  account: Account,
  execution: z.infer<typeof executionSchema>,
  signal: AbortSignal,
) => {
  const { analysis } = execution;
  if (!analysis) {
    return null;
  }
  const id = reportAnalysisId(analysis);
  const report = id
    ? await readAnalysisReport(account, { execution: execution.id, id }, signal)
    : null;
  return { ...analysis, report_id: id, view_url: report?.view_url ?? null };
};
