import { EvaluationError } from '../../../execution/errors.ts';
import { resultsErrors } from '../../errors.ts';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseJson } from '@malm/contracts';
import { savedAnalysisSchema, type EvalAgent, type SavedAnalysis } from '@malm/eval-contracts';
import type { prepareBundleAnalysis } from './prepare.ts';
import type { AnalysisOptions } from '../analyze.schema.ts';
import { loadAnalystSettings, analysisHash } from '../settings.ts';
import { finalizeAnalysis } from '../input/validate.ts';
import { validateMeasurementReferences } from '../input/measurements.ts';
import { saveAnalysisRecord, writeAnalysisFile } from '../storage.ts';
import { executeReview } from '../../../execution/review/execute-review.ts';
import { prepareReviewRuntime } from '../../../execution/review/runtime/prepare-runtime.ts';
import { createDiagnosticRedactor } from '../../../evidence/utils/diagnostic-redactor.ts';
import { readableCause } from './claude-failure.ts';
import { renderBundleAnalysis } from './report.ts';

export const bundleEvidenceFiles = (
  prepared: Awaited<ReturnType<typeof prepareBundleAnalysis>>,
) => {
  const files = [{ path: 'packet.json', text: prepared.text }, ...prepared.files];
  return [
    ...files,
    {
      path: 'manifest.json',
      text: JSON.stringify({
        sources: files.map((file) => ({
          status: 'available',
          path: file.path,
          bytes: Buffer.byteLength(file.text),
          sha256: analysisHash(file.text),
        })),
      }),
    },
  ];
};

type Prepared = Awaited<ReturnType<typeof prepareBundleAnalysis>>;
type ReviewResponse = Awaited<ReturnType<typeof executeReview>>;
type Settings = ReturnType<typeof loadAnalystSettings>;

interface Attempt {
  record: SavedAnalysis;
  unsafe: boolean;
}

interface AnalysisContext {
  prepared: Prepared;
  reviewer: EvalAgent;
  credential: string;
  options: AnalysisOptions;
  settings: Settings;
  directory: string;
}

const initialRecord = (
  prepared: Prepared,
  reviewer: EvalAgent,
  seed: { settings: Settings; analysisId: string | undefined },
): SavedAnalysis => ({
  analysis_id: seed.analysisId ?? randomUUID(),
  generated_at: new Date().toISOString(),
  source_sha256: prepared.packet.source_sha256,
  settings_sha256: seed.settings.sha256,
  reviewer: {
    coding_agent: reviewer.harness,
    model: reviewer.model,
    host: reviewer.host,
    reasoning_effort: reviewer.harness === 'codex' ? 'high' : null,
  },
  status: 'running',
  message: null,
  usage: {},
  facts: prepared.packet.facts,
  evidence: [],
  measurements: prepared.packet.measurements,
  sources: prepared.packet.sources,
  output: null,
});

const writeInputs = async (prepared: Prepared, settings: Settings, directory: string) => {
  await mkdir(join(directory, 'evidence'), { recursive: true, mode: 0o700 });
  for (const file of bundleEvidenceFiles(prepared)) {
    const path = join(directory, 'evidence', file.path);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeAnalysisFile(path, file.text);
  }
  await writeAnalysisFile(join(directory, 'prompt.md'), settings.prompt);
  await writeAnalysisFile(join(directory, 'schema.json'), JSON.stringify(settings.schema));
};

const callReviewer = async (context: AnalysisContext, record: SavedAnalysis) => {
  const { reviewer, credential, options, settings, directory } = context;
  options.signal?.throwIfAborted();
  const runtime = await (options.prepareRuntime ?? prepareReviewRuntime)(reviewer, options.signal);
  await writeAnalysisFile(join(directory, 'runtime.json'), JSON.stringify(runtime));
  return (options.execute ?? executeReview)({
    executionId: record.analysis_id,
    runtime,
    reviewer,
    credential,
    snapshot: join(directory, 'evidence'),
    prompt: settings.prompt,
    schema: settings.schema,
    reasoningEffort: record.reviewer.reasoning_effort ?? null,
    ...(options.signal ? { signal: options.signal } : {}),
  });
};

/** The analysis credential and plan-login values are not known to the prepared redactor. */
const redactAll = (context: AnalysisContext, text: string) =>
  createDiagnosticRedactor([context.credential, ...(context.options.secrets ?? [])])(
    context.prepared.redact(text),
  );

const writeResponseFiles = async (context: AnalysisContext, response: ReviewResponse) => {
  const { prepared, directory } = context;
  // Published with the analysis, so a bad reply can be read from its real text.
  await writeAnalysisFile(join(directory, 'response.txt'), redactAll(context, response.output));
  await writeAnalysisFile(
    join(directory, 'reviewer.log'),
    prepared.redact(JSON.stringify({ logs: response.logs, error: response.error })),
  );
};

const completedRecord = (
  prepared: Prepared,
  record: SavedAnalysis,
  response: ReviewResponse,
): SavedAnalysis => {
  if (Buffer.byteLength(response.output) > 1024 * 1024) {
    throw new EvaluationError(resultsErrors.analystOutputOversized());
  }
  const finalized = finalizeAnalysis(parseJson(prepared.redact(response.output)), prepared.packet);
  const {
    output,
    measurements,
    dropped: unmatched,
  } = validateMeasurementReferences(finalized.output, prepared.packet.observations);
  const dropped = [...finalized.dropped, ...unmatched];
  const cited = new Set(output.findings.flatMap((finding) => finding.evidence_ids));
  return {
    ...record,
    status: 'completed',
    message: dropped.length ? `Left out of the report: ${dropped.join('; ')}`.slice(0, 2000) : null,
    output,
    facts: finalized.facts,
    measurements,
    evidence: prepared.packet.evidence.filter((item) => cited.has(item.id)),
  };
};

/** The saved message carries the redacted cause so a failed row says why, not only that it failed. */
const withCause = (context: AnalysisContext, summary: string, cause: string | null | undefined) =>
  `${summary}${cause ? ` Cause: ${redactAll(context, cause).slice(0, 500)}` : ''}`;

const runReview = async (context: AnalysisContext, attempt: Attempt) => {
  const { prepared, options } = context;
  const response = await callReviewer(context, attempt.record);
  attempt.unsafe = response.retryable === false;
  await writeResponseFiles(context, response);
  attempt.record.usage = savedAnalysisSchema.shape.usage.parse(
    parseJson(prepared.redact(JSON.stringify(response.usage))),
  );
  if (attempt.unsafe) {
    attempt.record.status = 'error';
    attempt.record.message =
      'Reviewer termination or credential recovery is unconfirmed. Preserve the private attempt before retrying.';
  } else if (response.status !== 'completed' || options.signal?.aborted) {
    attempt.record.status =
      response.status === 'cancelled' || options.signal?.aborted ? 'cancelled' : 'error';
    const cause = readableCause(response.error, response.logs);
    attempt.record.message = withCause(context, 'The analyst did not finish.', cause);
  } else {
    attempt.record = completedRecord(prepared, attempt.record, response);
  }
};

const recordFailure = async (context: AnalysisContext, attempt: Attempt, error: unknown) => {
  attempt.record.status =
    context.options.signal?.aborted && !attempt.unsafe ? 'cancelled' : 'error';
  const cause = error instanceof Error ? error.message : 'Analysis failed.';
  attempt.record.message = withCause(context, 'Analysis failed; no source grades changed.', cause);
  await writeAnalysisFile(join(context.directory, 'error.txt'), context.prepared.redact(cause));
};

const publishReport = async (
  outputDirectory: string,
  record: SavedAnalysis,
  options: AnalysisOptions,
) => {
  await writeAnalysisFile(join(outputDirectory, 'analysis.json'), JSON.stringify(record, null, 2));
  await writeAnalysisFile(
    join(outputDirectory, 'report.html'),
    await renderBundleAnalysis(record, options.executionSummary),
  );
};

/** One isolated reviewer over frozen exports. The source executions and their grades are never written. */
export const analyzeBundleEvidence = async (
  prepared: Prepared,
  reviewer: EvalAgent,
  run: AnalysisOptions & { credential: string; outputDirectory: string },
) => {
  const { credential, outputDirectory, ...options } = run;
  // A new destination cannot overwrite an existing report or bypass a prior recovery state.
  await mkdir(dirname(outputDirectory), { recursive: true, mode: 0o700 });
  await mkdir(outputDirectory, { mode: 0o700 });
  const settings = loadAnalystSettings(reviewer, reviewer.harness === 'codex' ? 'high' : null);
  const attempt: Attempt = {
    record: initialRecord(prepared, reviewer, { settings, analysisId: options.analysisId }),
    unsafe: false,
  };
  const started = performance.now();
  const directory = join(outputDirectory, 'analysis', attempt.record.analysis_id);
  const context = { prepared, reviewer, credential, options, settings, directory };
  await writeInputs(prepared, settings, directory);
  await saveAnalysisRecord(outputDirectory, attempt.record);
  try {
    await runReview(context, attempt);
  } catch (error) {
    await recordFailure(context, attempt, error);
  }
  const { record } = attempt;
  record.finished_at = new Date().toISOString();
  record.duration_seconds = (performance.now() - started) / 1000;
  await saveAnalysisRecord(outputDirectory, record);
  if (!attempt.unsafe) {
    await publishReport(outputDirectory, record, options);
  }
  return {
    analysis_id: record.analysis_id,
    status: record.status,
    output_directory: outputDirectory,
    recovery_required: attempt.unsafe,
  };
};
