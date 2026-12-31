import { readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256, toJsonValue } from '@malm/contracts';
import type { z } from 'zod';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { ApiHttpError, apiClientError, requestApiJson } from '../../client.ts';
import { writeLocalFile, writeLocalJson } from '../../files/local.ts';
import {
  createDownloadOutputDirectory,
  downloadReceipt,
  writeArtifact,
  resultError,
  downloadEach,
} from './transfer.ts';
import { loadEvidence, unchanged } from './context.ts';
import { loadAttemptEvidence, unchangedAttemptEvidence } from '../history/evidence.ts';
import {
  resultOptionsSchema,
  downloadOptionsSchema,
  interactiveReportResponseSchema,
} from './results.schema.ts';
import { isControllerCheckpoint } from './controller.ts';
import {
  assertExpectedAction,
  controllerResults,
  nativeResults,
  verdictExitCode,
  type ResultRead,
} from './result-data.ts';
import { downloadControllerTrials } from './controller-download.ts';
import {
  analysisDownloadFields,
  analysisFileBytes,
  analysisFileCount,
  analysisReportPaths,
  analysisSummary,
  loadAnalysisDownload,
  withAnalysis,
  writeAnalysisReport,
} from './analysis-report.ts';
import { loadPdfDownload } from './pdf.ts';
import { retainedReportPath, writeDownloadReport, type DownloadReportTrial } from './report.ts';

type DownloadContext =
  Awaited<ReturnType<typeof loadAttemptEvidence>> | Awaited<ReturnType<typeof loadEvidence>>;
type DownloadManifest = NonNullable<DownloadContext['manifest']>;
type DownloadQuery = z.infer<typeof downloadOptionsSchema>;
type InteractiveReport = z.infer<typeof interactiveReportResponseSchema> | null;

/** The report-writing step after every checkpoint file is on disk. */
type DownloadReports = {
  context: DownloadContext;
  manifest: DownloadManifest;
  output: string;
  reportTrials: DownloadReportTrial[] | null;
  analysis: Awaited<ReturnType<typeof loadAnalysisDownload>>;
  deadline: AbortSignal;
};

const loadDownloadContext = async (
  options: z.infer<typeof accountOptionsSchema>,
  query: DownloadQuery,
  deadline: AbortSignal,
) =>
  query.trial !== undefined && query.attempt !== undefined
    ? await loadAttemptEvidence(
        options,
        { ...query, trial: query.trial, attempt: query.attempt },
        deadline,
      )
    : await loadEvidence(options, query, deadline);

const currentSource = (context: DownloadContext) =>
  context.source
    ? {
        current_request_id: context.execution.work_request.request_id,
        result_source: context.source,
      }
    : {};

const confirmUnchanged = async (context: DownloadContext, deadline: AbortSignal) => {
  if ('historical_attempt' in context) {
    await unchangedAttemptEvidence(context, deadline);
  } else {
    await unchanged(context, deadline);
  }
};

const nativeReportPath = async (step: DownloadReports, hasSummary: boolean) => {
  const { manifest } = step;
  if (step.reportTrials || hasSummary) {
    return null;
  }
  return await retainedReportPath(
    step.output,
    manifest.files,
    'kind' in manifest && manifest.kind === 'grade' ? manifest.result_revision : undefined,
  );
};

const readInteractiveReport = async (step: DownloadReports, route: string) =>
  step.reportTrials && step.context.hash !== null
    ? await requestApiJson(
        { origin: step.context.account.origin, key: step.context.account.key, path: route },
        interactiveReportResponseSchema,
        { maxBytes: 4096, timeoutMs: null, signal: step.deadline },
      ).catch((error: unknown) => {
        if (error instanceof ApiHttpError && error.status === 404) {
          return null;
        }
        throw error;
      })
    : null;

/** Write the interactive report when the API serves one, otherwise the local download report. */
const writeReports = async (step: DownloadReports) => {
  const { context, manifest, output } = step;
  const name = context.execution.config_snapshot.name;
  const hasSummary = manifest.files.some((file) => file.path === 'report.html');
  const nativeReport = await nativeReportPath(step, hasSummary);
  const reportRoute = `${context.root}/report`;
  const reportQuery = `?baseline=${context.hash ?? ''}`;
  const interactive = await readInteractiveReport(step, reportRoute + reportQuery);
  if (interactive?.file) {
    await writeArtifact(context.account, {
      route: reportRoute + '/files/' + interactive.file.path + reportQuery,
      root: output,
      descriptor: interactive.file,
      signal: step.deadline,
    });
    const summaryPath = 'execution-summary.html';
    await rename(join(output, 'report.html'), join(output, summaryPath));
    const rendered = join(output, interactive.file.path);
    const html = Buffer.from(
      await withAnalysis(await readFile(rendered, 'utf8'), step.analysis, output),
    );
    await writeLocalFile(join(output, 'report.html'), html, true);
    await rm(rendered);
    const file = { ...interactive.file, bytes: html.length, sha256: sha256(html) };
    return { summaryPath, interactive: { file } };
  }
  const summaryPath = await writeDownloadReport(output, {
    name,
    selection: step.reportTrials ?? nativeReport ?? [],
    hasSummary,
  });
  return { summaryPath, interactive };
};

const reportReceiptFields = (
  summaryPath: string | null | undefined,
  interactive: InteractiveReport,
) => ({
  ...(summaryPath ? { execution_summary_path: summaryPath } : {}),
  ...(interactive?.file
    ? { interactive_report: { ...interactive.file, path: 'report.html' } }
    : {}),
});

const downloadedFiles = (
  manifest: DownloadManifest,
  stats: { files: number } | null,
  interactive: InteractiveReport,
) => manifest.files.length + (stats?.files ?? 0) + (interactive?.file ? 1 : 0);

const outputPaths = (
  manifest: DownloadManifest,
  analysis: DownloadReports['analysis'],
  extra: string[],
) => [...manifest.files.map((file) => file.path), ...analysisReportPaths(analysis), ...extra];

const sumBytes = (files: readonly { bytes: number }[]) =>
  files.reduce((sum, file) => sum + file.bytes, 0);

const downloadedBytes = (
  manifest: DownloadManifest,
  stats: { bytes: number } | null,
  interactive: InteractiveReport,
) => sumBytes(manifest.files) + (stats?.bytes ?? 0) + (interactive?.file?.bytes ?? 0);

const writeCheckpointFiles = async (step: Omit<DownloadReports, 'reportTrials' | 'analysis'>) => {
  await downloadEach(step.manifest.files.entries(), ([index, file]) =>
    writeArtifact(step.context.account, {
      route: `${step.context.root}/artifacts/${String(index)}`,
      root: step.output,
      descriptor: file,
      signal: step.deadline,
    }),
  );
};

/** Bound a result read by its optional timeout and the caller's signal. */
export const resultDeadline = (timeout: number | undefined, signal: AbortSignal | undefined) =>
  AbortSignal.any([
    ...(timeout === undefined ? [] : [AbortSignal.timeout(timeout * 1000)]),
    ...(signal ? [signal] : []),
  ]);

export const readResults = async (
  options: z.infer<typeof accountOptionsSchema>,
  raw: z.input<typeof resultOptionsSchema>,
  read: ResultRead = {},
) => {
  const parsed = resultOptionsSchema.safeParse(raw);
  if (!parsed.success) {
    throw apiClientError(
      'RESULT_OPTIONS_INVALID',
      'Select a valid execution ID and, if supplied, a timer-safe timeout.',
    );
  }
  const query = parsed.data,
    deadline = resultDeadline(query.timeout, read.signal);
  try {
    const context = await loadEvidence(options, query, deadline),
      { manifest } = context;
    assertExpectedAction(context.execution, read.expectedAction);
    const data =
      manifest && isControllerCheckpoint(manifest)
        ? await controllerResults(context, manifest, deadline)
        : await nativeResults(context, manifest, deadline);
    const analysis = await analysisSummary(context.account, context.execution, deadline);
    return { data, analysis, exitCode: verdictExitCode(query.check, data.verdict) };
  } catch (error) {
    throw resultError(error instanceof Error ? error : new Error(), false);
  }
};

const downloadAnalysis = (context: DownloadContext, deadline: AbortSignal) =>
  'historical_attempt' in context
    ? Promise.resolve(null)
    : loadAnalysisDownload(context.account, context.execution, deadline);

export const downloadEvidence = async (
  options: z.infer<typeof accountOptionsSchema>,
  raw: z.input<typeof downloadOptionsSchema>,
  signal?: AbortSignal,
) => {
  const parsed = downloadOptionsSchema.safeParse(raw);
  if (!parsed.success) {
    throw apiClientError(
      'DOWNLOAD_OPTIONS_INVALID',
      'Select a valid execution ID, a new or empty output directory and timeout; use --trial and --attempt together.',
    );
  }
  const query = parsed.data,
    deadline = resultDeadline(query.timeout, signal);
  try {
    const context = await loadDownloadContext(options, query, deadline);
    const manifest = context.manifest;
    if (!manifest) {
      throw apiClientError(
        'RESULT_INCOMPLETE',
        'No verified evidence checkpoint is available to download.',
      );
    }
    const analysis = await downloadAnalysis(context, deadline);
    const pdf = await loadPdfDownload(query.pdf, context.account, { ...context, signal: deadline });
    const output = await createDownloadOutputDirectory(
      query.output,
      outputPaths(manifest, analysis, pdf.paths),
    );
    const receipt = join(output, downloadReceipt);
    const historical =
      'historical_attempt' in context ? { historical_attempt: context.historical_attempt } : {};
    const state = {
      schema_version: 1,
      origin: context.account.origin,
      organization_id: context.execution.org_id,
      evaluation_id: context.execution.evaluation_id,
      execution_id: query.execution,
      checkpoint_sha256: context.hash,
      manifest,
      ...historical,
      ...currentSource(context),
      ...analysisDownloadFields(analysis),
    };
    await writeLocalJson(receipt, toJsonValue({ ...state, complete: false }));
    const step = { context, manifest, output, deadline };
    await writeCheckpointFiles(step);
    await writeAnalysisReport(context.account, analysis, { output, signal: deadline });
    const { reportTrials, stats } = isControllerCheckpoint(manifest)
      ? await downloadControllerTrials({ context, manifest, output, signal: deadline })
      : { reportTrials: null, stats: null };
    const saved = await pdf.write(output);
    await confirmUnchanged(context, deadline);
    const { summaryPath, interactive } = await writeReports({ ...step, reportTrials, analysis });
    await writeLocalJson(
      receipt,
      toJsonValue({ ...state, ...reportReceiptFields(summaryPath, interactive), complete: true }),
    );
    return {
      evaluation_id: context.execution.evaluation_id,
      execution_id: query.execution,
      output,
      receipt_path: receipt,
      checkpoint_sha256: context.hash,
      ...historical,
      ...currentSource(context),
      ...saved.fields,
      files:
        downloadedFiles(manifest, stats, interactive) + analysisFileCount(analysis) + saved.files,
      ...analysisDownloadFields(analysis),
      bytes:
        downloadedBytes(manifest, stats, interactive) + analysisFileBytes(analysis) + saved.bytes,
      ...(stats ? { trial_index: stats } : {}),
      complete: true,
    };
  } catch (error) {
    throw resultError(error instanceof Error ? error : new Error(), true);
  }
};
