import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toJsonValue } from '@malm/contracts';
import {
  analysisCheckpointSchema,
  analysisStatusViewSchema,
  type executionSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { CliError } from '../../../errors.ts';
import { apiClientError, readApiJson } from '../../client.ts';
import type { loadAccount } from '../../account.ts';
import { writeLocalJson } from '../../files/local.ts';
import { jsonHash } from '../setup/definition.ts';
import { downloadEach, writeArtifact } from './transfer.ts';

type Account = Awaited<ReturnType<typeof loadAccount>>;
/** What reading an analysis needs from the account. */
type ReadAccount = Pick<Account, 'origin' | 'key'> & {
  identity: { organization: Pick<Account['identity']['organization'], 'id'> };
};
type Analysis = NonNullable<z.infer<typeof executionSchema>['analysis']>;

/** The analysis whose report to read: the latest if it completed, else the last that did. */
export const reportAnalysisId = (analysis: Analysis | null | undefined) => {
  if (!analysis) {
    return null;
  }
  return analysis.state === 'completed' ? analysis.id : analysis.last_success_id;
};

const analysisPath = (account: ReadAccount, id: string) =>
  `/v1/orgs/${account.identity.organization.id}/analyses/${id}`;

/** The analysis status with its browser view link, checked against the execution it belongs to. */
export const readAnalysisReport = async (
  account: ReadAccount,
  { execution, id }: { execution: string; id: string },
  signal: AbortSignal,
) => {
  const status = await readApiJson(
    { origin: account.origin, key: account.key, path: analysisPath(account, id) },
    analysisStatusViewSchema,
    { signal, headers: { 'malm-analysis-view': '1' } },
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
  account: ReadAccount,
  status: Awaited<ReturnType<typeof readAnalysisReport>>,
  signal: AbortSignal,
) => {
  const manifest = await readApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: `${analysisPath(account, status.id)}/checkpoint`,
    },
    analysisCheckpointSchema,
    { maxBytes: 1024 ** 2, signal },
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

const downloadAnalysisId = (analysis: Analysis | null | undefined) =>
  reportAnalysisId(analysis) ?? (analysis?.state === 'error' ? analysis.id : null);

/**
 * The verified analysis to save with the evidence: the report, else a failed attempt's files, so
 * its analyst reply can be read. Null when neither exists.
 */
export const loadAnalysisDownload = async (
  account: ReadAccount,
  execution: Pick<z.infer<typeof executionSchema>, 'id' | 'analysis'>,
  signal: AbortSignal,
): Promise<AnalysisDownload> => {
  const id = downloadAnalysisId(execution.analysis);
  if (!id) {
    return null;
  }
  try {
    const status = await readAnalysisReport(account, { execution: execution.id, id }, signal);
    // An analysis that failed before its analyst saved anything has no files.
    if (status.status === 'error' && !status.output) {
      return null;
    }
    return { status, ...(await readAnalysisCheckpoint(account, status, signal)) };
  } catch (error) {
    if (signal.aborted || !(error instanceof Error)) {
      throw error;
    }
    throw new CliError({
      code: 'DOWNLOAD_INCOMPLETE',
      message: `The analysis report could not be read, so nothing was downloaded: ${error.message}`,
      hint: 'Retry with a new or empty output directory. No cloud execution was changed.',
    });
  }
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
  ...(report
    ? {
        analysis_id: report.status.id,
        analysis_current: report.status.is_source_current,
      }
    : {}),
});

/** The number of files the analysis report adds to a download. */
export const analysisFileCount = (report: AnalysisDownload) =>
  report ? report.manifest.files.length + 1 : 0;

/** The bytes of the report files; the small checkpoint JSON is not counted. */
export const analysisFileBytes = (report: AnalysisDownload) =>
  report ? report.manifest.files.reduce((sum, file) => sum + file.bytes, 0) : 0;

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
  await downloadEach(manifest.files.entries(), ([index, file]) =>
    writeArtifact(account, {
      route: `${analysisPath(account, status.id)}/artifacts/${String(index)}`,
      root: output,
      descriptor: { ...file, path: `${analysisDirectory}/${file.path}` },
      signal,
    }),
  );
  await writeLocalJson(
    join(output, analysisDirectory, 'analysis-checkpoint.json'),
    toJsonValue(manifest),
    true,
  );
};

/** Copy a current analysis into the results report, which was rendered before the analysis ran. */
export const withAnalysis = async (
  html: string,
  report: {
    status: Pick<z.infer<typeof analysisStatusViewSchema>, 'status' | 'is_source_current'>;
  } | null,
  output: string,
) => {
  if (report?.status.status !== 'completed' || !report.status.is_source_current) {
    return html;
  }
  const analysis = await readFile(join(output, analysisDirectory, 'report.html'), 'utf8');
  return ['panels', 'sources'].reduce((merged, region) => {
    const marked = new RegExp(`<!--analysis-${region}-->.*?<!--/analysis-${region}-->`, 'su');
    const [rendered] = marked.exec(analysis) ?? [];
    return rendered === undefined ? merged : merged.replace(marked, () => rendered);
  }, html);
};

/** The analysis is advisory: an unreadable report is returned as an error, not thrown. */
const tryReadReport = async (
  account: ReadAccount,
  ids: { execution: string; id: string },
  signal: AbortSignal,
) => {
  try {
    return { report: await readAnalysisReport(account, ids, signal), error: null };
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return {
      report: null,
      error: error instanceof Error ? error.message : 'The analysis could not be read.',
    };
  }
};

/** The execution's analysis for a results read, with the link to its report when one completed. */
export const analysisSummary = async (
  account: ReadAccount,
  execution: Pick<z.infer<typeof executionSchema>, 'id' | 'analysis'>,
  signal: AbortSignal,
) => {
  const { analysis } = execution;
  if (!analysis) {
    return null;
  }
  const id = reportAnalysisId(analysis);
  const { report, error } = id
    ? await tryReadReport(account, { execution: execution.id, id }, signal)
    : { report: null, error: null };
  return {
    ...analysis,
    report_id: report ? id : null,
    view_url: report?.view_url ?? null,
    // False when the report is from earlier evidence than the execution's current evidence.
    report_current: report ? report.is_source_current : null,
    report_error: error,
  };
};
