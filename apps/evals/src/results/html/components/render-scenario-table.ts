import { agentModelLabel, median } from '@malm/eval-contracts';
import { summarizeScenarioResults } from '../../../grading/shared/summarize-scenario-results.ts';
import { scenarioResultLabel } from '../../../grading/shared/scenario-result.ts';
import { icon } from '../icons.ts';
const resultIcons = {
  passed: 'Check',
  failed: 'X',
  ungradable: 'Question',
  error: 'WarningCircle',
  not_graded: 'Info',
} as const;
import {
  escapeHtml as html,
  interfaceCallCount,
  type ReportExecution,
  type ReportTrial,
} from '../state/html-format.ts';

const cellSummary = (trials: ReportTrial[]) =>
  summarizeScenarioResults(
    trials.map(({ trial, result }) => ({
      execution_id: trial.execution_id,
      trial_id: trial.trial_id,
      result,
    })),
  );

/** A partial pass rate never rounds to a share of trials it has not reached. */
const passRateLabel = (rate: number): string =>
  `${String(rate === 0 || rate === 100 ? rate : Math.min(99, Math.max(1, Math.round(rate))))}%`;

const hasIssue = (entry: ReportTrial): boolean =>
  entry.trial.status !== 'completed' ||
  entry.record_status !== 'available' ||
  entry.grade_status !== 'available' ||
  ['ungradable', 'error', 'not_graded'].includes(entry.result);

const scenarioName = (id: string): string => {
  const words = id.replaceAll(/[-_]+/gu, ' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

export const renderAttemptMenu = (trials: ReportTrial[], id: string, groupId?: string): string =>
  `<div popover class="attempt-menu" id="${html(id)}" aria-label="Choose trial">${trials
    .map(
      ({ trial, result }) =>
        `<button type="button" ${groupId ? `data-detail="${html(groupId)}" data-open-attempt` : 'data-select-attempt'}="${html(trial.trial_id)}"><span>Trial ${html(trial.repetition)}</span><span class="${result === 'passed' ? 'pass' : result === 'failed' ? 'fail' : 'issue'}">${html(scenarioResultLabel[result])}</span></button>`,
    )
    .join('')}</div>`;

type Summary = ReturnType<typeof cellSummary>;
type Scenario = ReportTrial['scenario'];
type TableGroup = { id: string; title: string; trials: ReportTrial[] };

const scenarioFilters = (all: ReportTrial[]): string => {
  const total = cellSummary(all);
  const issues = all.some(hasIssue);
  return [
    total.failed > 0 ? 'failed' : '',
    issues ? 'execution' : '',
    !issues && total.total > 0 && total.passed === total.total ? 'passed' : '',
  ]
    .filter(Boolean)
    .join(' ');
};

const countLabels = (summary: Summary): string =>
  [
    summary.passed ? `${String(summary.passed)} passed` : '',
    summary.failed ? `${String(summary.failed)} failed` : '',
    summary.ungradable ? `${String(summary.ungradable)} ungradable` : '',
    summary.errors ? `${String(summary.errors)} errors` : '',
    summary.not_graded ? `${String(summary.not_graded)} not graded` : '',
  ]
    .filter(Boolean)
    .join(', ');

const cellResultLabel = (trials: ReportTrial[], summary: Summary): string =>
  trials.length === 1 && trials[0]
    ? scenarioResultLabel[trials[0].result]
    : countLabels(summary) || 'Not graded';

const medianTaskSeconds = (trials: ReportTrial[]) =>
  median(
    trials.flatMap(({ evidence }) => {
      const task = 'steps' in evidence.harbor ? evidence.harbor.steps.task : null;
      return task && !task.failure && task.duration_seconds !== null ? [task.duration_seconds] : [];
    }),
  );

// A partial call trace is a lower bound. Keep it in trial details only.
const medianCompleteCalls = (trials: ReportTrial[]) => {
  const calls = trials.map((entry) => {
    const count = interfaceCallCount(entry);
    return count?.coverage === 'complete' ? count.confirmed_calls : null;
  });
  return calls.every((value) => value !== null) ? median(calls) : null;
};

const cellStyle = (summary: Summary, trials: ReportTrial[]): string => {
  if (summary.failed && !summary.passed && summary.failed === trials.length) {
    return 'fail';
  }
  if (summary.failed || trials.some(hasIssue)) {
    return 'issue';
  }
  return summary.graded === 0 ? 'incomplete' : 'pass';
};

const cellResultIcon = (trials: ReportTrial[], summary: Summary): string => {
  const single = trials.length === 1 ? trials[0] : undefined;
  if (single) {
    return (
      icon(resultIcons[single.result]) +
      (single.result === 'passed' && hasIssue(single) ? icon('WarningCircle') : '')
    );
  }
  return summary.pass_rate === null
    ? 'No graded trials'
    : `${passRateLabel(summary.pass_rate)}<small>${String(summary.passed)}/${String(summary.total)} passed</small>`;
};

const renderCell = (trials: ReportTrial[], id: string, title: string): string => {
  const summary = cellSummary(trials);
  const resultLabel = cellResultLabel(trials, summary);
  const time = medianTaskSeconds(trials);
  const callMedian = medianCompleteCalls(trials);
  const label = `${title}. ${resultLabel}; ${String(trials.length)} scheduled repetitions. Open for statuses and evidence.`;
  const multiple = trials.length > 1;
  return `<td><button class="scenario-result ${cellStyle(summary, trials)}" data-detail="${id}" ${multiple ? `popovertarget="${id}-attempts"` : ''} title="${html(label)}" aria-label="${html(label)}" data-result="${html(resultLabel)}" data-calls="${html(callMedian ?? 'Unavailable')}" data-time="${time === null ? 'Unavailable' : `${time.toFixed(1)} s`}"><span class="result-value">${cellResultIcon(trials, summary)}</span><span class="result-action">${multiple ? icon('CaretDown') : 'View details'}</span></button>${multiple ? renderAttemptMenu(trials, `${id}-attempts`, id) : ''}</td>`;
};

const renderRow = (
  execution: ReportExecution,
  scenario: Scenario,
  position: { scenarioIndex: number; groups: TableGroup[] },
): string => {
  const { scenarioIndex, groups } = position;
  const all = execution.trials.filter((entry) => entry.scenario.id === scenario.id);
  const cells = execution.agents
    .map((agent, index) => {
      const trials = all.filter((entry) => entry.trial.coding_agent_index === index);
      const id = `case-${String(scenarioIndex)}-${String(index)}`;
      const title = `${scenario.id} — ${agent.harness} / ${agentModelLabel(agent)}`;
      groups.push({ id, title, trials });
      return renderCell(trials, id, title);
    })
    .join('');
  return `<tr class="scenario-row" data-search="${html(`${scenario.id} ${scenario.prompt}`.toLowerCase())}" data-filters="${scenarioFilters(all)}"><td title="${html(scenario.prompt)}"><span class="case-name">${html(scenarioName(scenario.id))}</span></td>${cells}</tr>`;
};

export const renderScenarioTable = (execution: ReportExecution) => {
  const scenarios = [
    ...new Map(execution.trials.map((entry) => [entry.scenario.id, entry.scenario])).values(),
  ];
  const groups: TableGroup[] = [];
  const rows = scenarios
    .map((scenario, scenarioIndex) => renderRow(execution, scenario, { scenarioIndex, groups }))
    .join('');
  return { rows, groups };
};
