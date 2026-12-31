// What the PDF says, worked out from the results answer alone. No I/O, no new counting.
import {
  agentModelLabel,
  cellKey,
  type AnalystOutput,
  type executionResultsResponseSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';

type Results = z.infer<typeof executionResultsResponseSchema>;
type Trial = Results['execution']['trials'][number];

export type ReportAnalysis = {
  /** False when the run's results changed after the analysis was made. */
  current: boolean;
  output: Pick<AnalystOutput, 'findings' | 'recommendations'>;
};

export type ReportInput = {
  /** The evaluation's name; the results answer does not carry it. */
  name: string;
  results: Results;
  analysis?: ReportAnalysis | undefined;
  /** The web app's origin; without one the report has no links. */
  webOrigin?: string | undefined;
};

export type Mark = 'passed' | 'failed' | 'none';
export type Reason = { agent: string; text: string; url?: string | undefined };
export type ReportData = {
  title: string;
  date: string;
  product: string;
  agents: string;
  stats: { label: string; value: string }[];
  findings: {
    title: string;
    observation: string;
    recommendations: { title: string; change: string }[];
  }[];
  findingsNote?: string | undefined;
  columns: { name: string; model: string }[];
  rows: { scenario: string; cells: { mark: Mark; text: string }[] }[];
  failures: { scenario: string; checks: { name: string; reasons: Reason[] }[] }[];
  unjudged: { label: string; status: string; note?: string; url?: string | undefined }[];
};

const agentNames = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' } as const;
/** Only an extreme reason is cut; everything shorter prints in full. */
export const reasonLimit = 1500;
const didNotFinish = 'The trial did not finish.';

const readable = (id: string) => id.charAt(0).toUpperCase() + id.slice(1).replaceAll('-', ' ');

const duration = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${String(Math.floor(seconds / 60))}m ${String(seconds % 60).padStart(2, '0')}s`;
};

/** Whole sentences up to the limit; a single longer sentence is cut between words. */
const capped = (value: string) => {
  const text = value.replaceAll(/\s+/gu, ' ').trim();
  if (text.length <= reasonLimit) {
    return { text, cut: false };
  }
  const head = text.slice(0, reasonLimit + 1);
  const sentence = Math.max(...['. ', '! ', '? '].map((end) => head.lastIndexOf(end)));
  const word = head.lastIndexOf(' ');
  const wordEnd = word > 0 ? word : reasonLimit;
  const end = sentence > 0 ? sentence + 1 : wordEnd;
  return { text: text.slice(0, end), cut: true };
};

const cost = (trials: Trial[]) => {
  const ran = trials.filter((trial) => trial.execution_status !== 'not_started');
  const known = ran.flatMap((trial) => trial.facts?.cost_usd ?? []);
  // A partial sum would read as the whole cost.
  return known.length > 0 && known.length === ran.length
    ? `$${known.reduce((sum, value) => sum + value, 0).toFixed(2)}`
    : 'Not recorded';
};

const decided = (trial: Trial) => trial.result === 'passed' || trial.result === 'failed';

// Results written before eval.json named a host carry none.
const hostedModel = ({ model, host }: { model: string; host?: string | undefined }) =>
  host === undefined ? model : agentModelLabel({ model, host });

/** Names each agent column, with the model only when one agent appears twice. */
const labeller = (columns: Results['execution']['coding_agents'], trials: Trial[]) => {
  const perCell = Map.groupBy(trials, cellKey);
  return (trial: Trial) => {
    const twice = columns.filter((column) => column.coding_agent === trial.coding_agent).length > 1;
    const repeated = (perCell.get(cellKey(trial))?.length ?? 0) > 1;
    return [
      agentNames[trial.coding_agent],
      ...(twice ? [hostedModel(trial)] : []),
      ...(repeated ? [`repetition ${String(trial.repetition)}`] : []),
    ].join(', ');
  };
};

const cellOf = (results: Results, trials: Trial[]): { mark: Mark; text: string } => {
  const [first] = trials;
  const cell = first && results.execution.cells.find((entry) => cellKey(entry) === cellKey(first));
  if (!cell || !trials.some(decided)) {
    const notStarted = trials.every((trial) => trial.execution_status === 'not_started');
    return { mark: 'none', text: notStarted ? 'Not run' : 'No verdict' };
  }
  return {
    mark: cell.status === 'passed' ? 'passed' : 'failed',
    text: `${String(cell.trials_passed)}/${String(cell.trials_total)}`,
  };
};

type Context = {
  label: (trial: Trial) => string;
  url: (trial: Trial) => string | undefined;
};

const failedChecks = (trial: Trial) => (trial.checks ?? []).filter((c) => c.verdict === 'failed');

const reasonOf = (trial: Trial, explanation: string | null, { label, url }: Context): Reason => {
  const link = url(trial);
  // A crashed agent's explanation can be a stack trace or a command line.
  if (trial.execution_status !== 'completed') {
    return { agent: label(trial), text: didNotFinish, url: link };
  }
  const { text, cut } = capped(explanation ?? '');
  if (!cut) {
    return { agent: label(trial), text };
  }
  return { agent: label(trial), text: link ? text : `${text} …`, url: link };
};

/** One block per failed check of a scenario, with each agent that failed it. */
const scenarioFailures = (trials: Trial[], context: Context) => {
  const checks = new Map<string, Reason[]>();
  for (const trial of trials.filter((entry) => entry.result === 'failed')) {
    const failed = failedChecks(trial);
    for (const check of failed) {
      const name = readable(check.id);
      checks.set(name, [...(checks.get(name) ?? []), reasonOf(trial, check.explanation, context)]);
    }
    // A failed trial without a failed check is still listed, with its link.
    if (failed.length === 0) {
      const reason = { agent: context.label(trial), text: '', url: context.url(trial) };
      checks.set('', [...(checks.get('') ?? []), reason]);
    }
  }
  return [...checks].map(([name, reasons]) => ({ name, reasons }));
};

const unjudgedOf = (trial: Trial, { label, url }: Context) => {
  const entry = { label: `${trial.scenario_id}, ${label(trial)}`, url: url(trial) };
  if (trial.execution_status === 'not_started') {
    return { ...entry, status: 'Not run' };
  }
  return {
    ...entry,
    status: 'No verdict',
    ...(trial.execution_status === 'completed' ? {} : { note: didNotFinish }),
  };
};

const findingsOf = (analysis: ReportAnalysis | undefined) =>
  (analysis?.output.findings ?? []).map((finding) => ({
    title: finding.title,
    observation: finding.observation,
    recommendations: (analysis?.output.recommendations ?? [])
      .filter((entry) => entry.finding_ids.includes(finding.id))
      .map((entry) => ({ title: entry.title, change: entry.proposed_change })),
  }));

export const reportData = (input: ReportInput): ReportData => {
  const { results, analysis, webOrigin } = input;
  const { execution } = results;
  const { trials, coding_agents: columns } = execution;
  const context: Context = {
    label: labeller(columns, trials),
    url: (trial) =>
      webOrigin &&
      new URL(
        `/executions/${execution.execution_id}/trials/${encodeURIComponent(trial.trial_id)}`,
        webOrigin,
      ).href,
  };
  const findings = findingsOf(analysis);
  return {
    title: input.name,
    date: new Date(execution.created_at).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }),
    product: [execution.company.product.name, execution.candidate.version].join(' ').trim(),
    agents: [...new Set(columns.map((column) => agentNames[column.coding_agent]))].join(', '),
    stats: [
      {
        label: 'Passed',
        value: `${String(execution.summary.passed)}/${String(execution.summary.total)}`,
      },
      {
        label: 'Median time',
        value:
          execution.p50_duration_ms == null ? 'Not recorded' : duration(execution.p50_duration_ms),
      },
      { label: 'Cost', value: cost(trials) },
    ],
    findings,
    ...(findings.length > 0 && !analysis?.current
      ? { findingsNote: 'From an earlier result' }
      : {}),
    columns: columns.map((column) => ({
      name: agentNames[column.coding_agent],
      model: hostedModel(column),
    })),
    rows: execution.scenarios.map(({ id }) => ({
      scenario: id,
      cells: columns.map((column) =>
        cellOf(
          results,
          trials.filter(
            (trial) =>
              trial.scenario_id === id &&
              trial.coding_agent === column.coding_agent &&
              trial.model === column.model &&
              trial.host === column.host &&
              trial.auth_method === column.auth_method,
          ),
        ),
      ),
    })),
    failures: execution.scenarios
      .map(({ id }) => ({
        scenario: id,
        checks: scenarioFailures(
          trials.filter((trial) => trial.scenario_id === id),
          context,
        ),
      }))
      .filter((scenario) => scenario.checks.length > 0),
    unjudged: trials.filter((trial) => !decided(trial)).map((trial) => unjudgedOf(trial, context)),
  };
};
