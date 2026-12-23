import { EvaluationError } from '../execution/errors.ts';
import { resultsErrors } from './errors.ts';
import { v4 as randomUUID } from 'uuid';
import { join } from 'node:path';
import { readResults, type EvaluationResults } from './read-results.ts';
import { renderHtmlReport, reportRedactionSecrets } from './html/render-html-report.ts';
import { reportHash, reportSourceSignature } from './html/state/report-state.ts';
import { toEvaluationResultsArtifact } from './artifacts/evaluation/evaluation-results.ts';
import { prepareTraceArtifacts } from './artifacts/evaluation/prepare-trace-artifacts.ts';
import { evaluationRoot, readExecutionRecord } from '../storage/execution-storage.ts';
import { resolvePublicRedactionSecrets } from '../credentials.ts';
import { redactionValuesAvailable } from '../storage/io/redaction.ts';
import type { ResultArtifacts } from './write-result-artifacts.schema.ts';
import { atomicFile as publish, durableDirectory } from '../storage/io/atomic-file.ts';
import { parseJson, resourceIdSchema } from '@malm/contracts';

import {
  evaluationResultsArtifactSchema,
  type EvaluationTraceArtifact,
} from '@malm/eval-contracts';
import { createDiagnosticRedactor } from '../evidence/utils/diagnostic-redactor.ts';
import type { ResultRevisionSelection } from './selection/revision.schema.ts';

export type { ResultArtifacts } from './write-result-artifacts.schema.ts';

type ArtifactOptions = {
  pdfAvailable?: boolean;
  secrets?: string[];
  retainedTraces?: EvaluationTraceArtifact[];
  revision?: string;
  promote?: boolean;
};
type ExecutionResult = EvaluationResults['executions'][number];

const assertCompleteExecution = (evaluationResults: EvaluationResults) => {
  const [execution] = evaluationResults.executions;
  if (
    !execution ||
    evaluationResults.executions.length !== 1 ||
    evaluationResults.selection.scenario ||
    evaluationResults.selection.trial
  ) {
    throw new EvaluationError(resultsErrors.artifactsNeedCompleteExecution());
  }
  return execution;
};

const renderResultFiles = async (
  evaluationResults: EvaluationResults,
  generatedAt: string,
  options: ArtifactOptions,
) => {
  const traces = await prepareTraceArtifacts(evaluationResults, generatedAt, {
    secrets: options.secrets,
    retainedTraces: options.retainedTraces,
  });
  const artifact = toEvaluationResultsArtifact(evaluationResults, generatedAt, {
    tracePaths: new Map(traces.map((trace) => [trace.trace.trial_id, trace.path])),
    secrets: reportRedactionSecrets(options.secrets ?? []),
    traces: traces.map((trace) => trace.trace),
  });
  const [renderedHtml, artifactJson] = await Promise.all([
    renderHtmlReport(evaluationResults, generatedAt, {
      ...options,
      ...(options.retainedTraces ? { retainedTraces: traces.map((entry) => entry.trace) } : {}),
    }),
    Promise.resolve(`${JSON.stringify(artifact, null, 2)}\n`),
  ]);
  const safeJson = createDiagnosticRedactor(
    reportRedactionSecrets(options.secrets ?? []),
    'structured',
  )(artifactJson);
  const json = `${JSON.stringify(evaluationResultsArtifactSchema.parse(parseJson(safeJson)), null, 2)}\n`;
  return { traces, renderedHtml, json };
};

type RenderedFiles = Awaited<ReturnType<typeof renderResultFiles>>;

const writeResultFiles = async (directory: string, rendered: RenderedFiles) => {
  const tracesPath = join(directory, 'traces');
  await durableDirectory(tracesPath);
  await Promise.all(
    rendered.traces.map((trace) =>
      publish(join(tracesPath, trace.filename), `${JSON.stringify(trace.trace, null, 2)}\n`),
    ),
  );
  await publish(join(directory, 'report.html'), rendered.renderedHtml);
  await publish(join(directory, 'results.json'), rendered.json);
};

const writeReceipts = async (
  directory: string,
  receipt: {
    execution: ExecutionResult;
    revision: string;
    generatedAt: string;
    rendered: RenderedFiles;
  },
) => {
  const { execution, revision, generatedAt, rendered } = receipt;
  await publish(
    join(directory, 'report-state.json'),
    `${JSON.stringify(
      {
        status: 'available',
        generated_at: generatedAt,
        source_signature: reportSourceSignature(
          execution.status,
          execution.trials,
          execution.analysis,
        ),
        html_sha256: reportHash(rendered.renderedHtml),
        results_sha256: reportHash(rendered.json),
      },
      null,
      2,
    )}\n`,
  );
  await publish(
    join(directory, 'manifest.json'),
    `${JSON.stringify(
      {
        revision,
        execution_id: execution.execution_id,
        trials: execution.trials.map((entry) => ({
          trial_id: entry.trial.trial_id,
          attempt: entry.trial.attempt,
          grade_id: entry.grade?.grade_id ?? null,
        })),
        files: [
          { path: 'report.html', sha256: reportHash(rendered.renderedHtml) },
          { path: 'results.json', sha256: reportHash(rendered.json) },
          ...rendered.traces.map((trace) => ({
            path: trace.path,
            sha256: reportHash(`${JSON.stringify(trace.trace, null, 2)}\n`),
          })),
        ],
      },
      null,
      2,
    )}\n`,
  );
};

const failedArtifacts = (
  paths: { report: string; results: string },
  failure: { message: string; hint: string },
): ResultArtifacts => ({
  report: { status: 'failed', path: paths.report, ...failure },
  results: { status: 'failed', path: paths.results, ...failure },
});

export const writeResultArtifactsFromResults = async (
  evaluationResults: EvaluationResults,
  generatedAt: string,
  options: ArtifactOptions = {},
): Promise<ResultArtifacts> => {
  const execution = assertCompleteExecution(evaluationResults);
  const revision = resourceIdSchema.parse(options.revision ?? randomUUID());
  const directory = join(execution.directory, 'results/revisions', revision);
  const reportPath = join(directory, 'report.html');
  const resultsPath = join(directory, 'results.json');
  let stage = 'rendering saved results';
  try {
    const rendered = await renderResultFiles(evaluationResults, generatedAt, options);
    stage = 'writing result artifacts';
    await writeResultFiles(directory, rendered);
    stage = 'writing the result generation receipt';
    await writeReceipts(directory, { execution, revision, generatedAt, rendered });
    if (options.promote !== false) {
      await publish(
        join(execution.directory, 'results/current.json'),
        `${JSON.stringify({ revision })}\n`,
        true,
      );
    }
    return {
      report: { status: 'available', path: reportPath, generated_at: generatedAt },
      results: { status: 'available', path: resultsPath, generated_at: generatedAt },
    };
  } catch {
    return failedArtifacts(
      { report: reportPath, results: resultsPath },
      {
        message: `Result artifact generation failed while ${stage} for ${execution.execution_id}. Saved execution and grades are unchanged.`,
        hint: `Check that saved results and installed report assets are readable, and that ${directory} is writable with free disk space. Retry result generation with this evaluation and execution ID; no agent execution is needed.`,
      },
    );
  }
};

const readFailure = (redactionBlocked: boolean, executionId: string) =>
  redactionBlocked
    ? {
        message:
          'Public report rendering requires the original redaction values or verified sanitized evidence.',
        hint: 'Keep private evidence and previous verified reports. Restore matching values privately or use a verified sanitized source before rendering again.',
      }
    : {
        message: `Result artifact generation failed while reading saved results for ${executionId}. Saved execution and grades are unchanged.`,
        hint: 'Check that the saved execution exists and is readable, then retry result generation; no agent execution is needed.',
      };

export const writeResultArtifacts = async (
  evaluationId: string,
  executionId: string,
  options: {
    pdfAvailable?: boolean;
    executionDirectory?: string;
    secrets?: string[];
    revisions?: ResultRevisionSelection;
  } = {},
): Promise<ResultArtifacts> => {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u.test(executionId)) {
    throw new EvaluationError(resultsErrors.artifactsNeedExactExecutionId());
  }
  let redactionBlocked = false;
  try {
    const results = await readResults(
      evaluationId,
      { execution_id: executionId },
      { executionDirectory: options.executionDirectory, revisions: options.revisions },
    );
    const selected = results.executions[0];
    if (!selected) {
      throw new EvaluationError(resultsErrors.executionUnavailable());
    }
    const record = await readExecutionRecord(selected.directory);
    const secrets = options.secrets ?? (await resolvePublicRedactionSecrets(record.config));
    if (!redactionValuesAvailable(record, secrets)) {
      redactionBlocked = true;
      throw new EvaluationError(resultsErrors.redactionValuesUnavailable());
    }
    return await writeResultArtifactsFromResults(results, new Date().toISOString(), {
      ...options,
      secrets,
    });
  } catch {
    const directory = join(
      options.executionDirectory ?? join(evaluationRoot(evaluationId), 'executions', executionId),
      'results',
    );
    return failedArtifacts(
      { report: join(directory, 'report.html'), results: join(directory, 'results.json') },
      readFailure(redactionBlocked, executionId),
    );
  }
};
