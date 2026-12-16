import { EvaluationError } from '../execution/errors.ts';
import { resultsErrors } from './errors.ts';
import { getExecutionTrials } from '../execution/enumerate-trials.ts';
import { readResultTrials } from './selection/read.ts';
import { summarizeScenarioResults } from '../grading/shared/summarize-scenario-results.ts';
import {
  readHtmlReportStatus,
  reportSourceSignature,
  reportHash,
} from './html/state/report-state.ts';
import type { ResultSelection } from './read-results.schema.ts';
import { inspectExecutionOwner } from '../storage/execution-lock.ts';
import { readAnalysisView } from './analysis/storage.ts';
import { buildAnalysisTakeaway } from './analysis/input/facts.ts';
import { scheduledTrialRecords } from './scheduled-trial-records.ts';
import { readTrialResult, type TrialReadContext } from './read-trial-result.ts';
import { selectSavedExecutions, type ReadResultsOptions } from './select-executions.ts';
import type { EvaluationAnalysis, EvaluationTakeaway } from '@malm/eval-contracts';

type SavedExecution = Awaited<ReturnType<typeof selectSavedExecutions>>[number];
type Execution = SavedExecution['execution'];
type TrialResult = Awaited<ReturnType<typeof readTrialResult>>;

/** Coarse report taxonomy: both MCP transports render as MCP. */
const reportInterface = (
  kind: 'cli' | 'mcp-stdio' | 'mcp-http' | 'plugin',
): 'cli' | 'mcp' | 'plugin' => (kind === 'mcp-stdio' || kind === 'mcp-http' ? 'mcp' : kind);
export type { ResultSelection } from './read-results.schema.ts';

// Evidence summaries expose recorded facts without embedding raw histories.

const assertExecutionBelongs = (
  execution: Execution,
  evaluationId: string,
  selection: ResultSelection,
) => {
  if (
    execution.evaluation_id !== evaluationId ||
    (selection.execution_id && execution.execution_id !== selection.execution_id)
  ) {
    throw new EvaluationError(resultsErrors.executionOtherEvaluation());
  }
};

const readAnalysisFields = async (
  { directory, execution }: SavedExecution,
  allTrials: TrialResult[],
  hashes: Pick<TrialReadContext, 'sourceHashes' | 'documentHashes'>,
) => {
  const { sourceHashes, documentHashes } = hashes;
  const analysisSource = reportHash(
    JSON.stringify({
      record: execution,
      trials: [...sourceHashes].sort(([a], [b]) => a.localeCompare(b)),
    }),
  );
  const fields: {
    analysis_source_sha256?: string;
    analysis_documents_sha256?: Record<string, string>;
    takeaway?: EvaluationTakeaway;
    analysis?: EvaluationAnalysis;
  } = {
    analysis_source_sha256: analysisSource,
    analysis_documents_sha256: Object.fromEntries(documentHashes),
    takeaway: buildAnalysisTakeaway(
      allTrials.map((entry) => ({ ...entry.trial, result: entry.result })),
    ),
    analysis: await readAnalysisView(directory, analysisSource),
  };
  return fields;
};

const filterSelectedTrials = (allTrials: TrialResult[], selection: ResultSelection) => {
  const trials = allTrials.filter(
    (entry) =>
      (!selection.scenario || entry.trial.scenario_id === selection.scenario) &&
      (!selection.trial || entry.trial.trial_id === selection.trial),
  );
  if (selection.trial && !trials.length) {
    throw new EvaluationError(resultsErrors.selectedTrialNotFound());
  }
  return trials;
};

const candidateSummary = (candidate: Execution['candidate']) => ({
  kind: candidate.kind,
  ...candidate.identity,
  ...(candidate.kind === 'plugin'
    ? { format: candidate.format, components: candidate.inspection }
    : {}),
});

const readExecutionResult = async (
  saved: SavedExecution,
  query: { evaluationId: string; selection: ResultSelection },
  revisions: ReadResultsOptions['revisions'],
) => {
  const { evaluationId, selection } = query;
  const { directory, execution } = saved;
  assertExecutionBelongs(execution, evaluationId, selection);
  const savedTrials = await readResultTrials(directory, execution, revisions);
  const owner = await inspectExecutionOwner(directory);
  const records = scheduledTrialRecords(execution, savedTrials, getExecutionTrials(execution));
  const sourceHashes = new Map<string, string>();
  const documentHashes = new Map<string, string>();
  const context: TrialReadContext = {
    directory,
    execution,
    owner,
    savedTrials,
    revisions,
    sourceHashes,
    documentHashes,
  };
  const allTrials = await Promise.all(records.map((trial) => readTrialResult(trial, context)));
  const analysisFields = await readAnalysisFields(saved, allTrials, {
    sourceHashes,
    documentHashes,
  });
  const report = await readHtmlReportStatus(
    directory,
    reportSourceSignature(execution.status, allTrials, analysisFields.analysis),
  );
  const trials = filterSelectedTrials(allTrials, selection);
  const summaryInputs = trials.map(({ trial, result }) => ({
    execution_id: execution.execution_id,
    trial_id: trial.trial_id,
    result,
  }));
  return {
    ...analysisFields,
    directory,
    execution_id: execution.execution_id,
    name: execution.config.name,
    company: execution.config.company,
    status: execution.status,
    created_at: execution.created_at,
    finished_at: execution.finished_at ?? null,
    failure: execution.failure ?? null,
    finalization_errors: execution.finalization_errors ?? [],
    grading_errors: execution.grading_errors ?? [],
    report,
    interface: reportInterface(execution.config.interface.kind),
    candidate: candidateSummary(execution.candidate),
    runtime: execution.candidate.runtime,
    summary: summarizeScenarioResults(summaryInputs),
    agents: execution.config.agents.trials.map((agent, index) => ({
      ...agent,
      auth_method: agent.auth.kind,
      summary: summarizeScenarioResults(
        summaryInputs.filter(
          (_, trialIndex) => trials[trialIndex]?.trial.coding_agent_index === index,
        ),
      ),
    })),
    trials,
  };
};

/** Select saved executions only. Scenario history uses historical configuration, not today's scenarios. */
export const readResults = async (
  evaluationId: string,
  selection: ResultSelection = {},
  options: ReadResultsOptions = {},
) => {
  const selected = await selectSavedExecutions(evaluationId, selection, options);
  const executions = await Promise.all(
    selected.map((saved) =>
      readExecutionResult(saved, { evaluationId, selection }, options.revisions),
    ),
  );
  return { evaluation_id: evaluationId, selection, executions };
};

export type { EvaluationResults } from './read-results.schema.ts';
