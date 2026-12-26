import { agentModelLabel } from '@malm/eval-contracts';
import { minimumRedactedKnownValueLength } from '@malm/contracts';
import { escapeHtml as html, type ReportExecution } from './state/html-format.ts';
import { icon } from './icons.ts';

export const agentNames = { codex: 'Codex', claude: 'Claude Code', opencode: 'OpenCode' };

const shortSecretWarning = (secrets: string[] | undefined): string[] =>
  secrets?.some((secret) => secret.length > 0 && secret.length < minimumRedactedKnownValueLength)
    ? [
        `Known credential values shorter than ${String(minimumRedactedKnownValueLength)} characters are not replaced in this report; review it before sharing.`,
      ]
    : [];

const executionWarnings = (execution: ReportExecution): string[] => [
  ...(execution.status === 'running'
    ? ['This execution is still active. Results may change.']
    : []),
  ...(execution.failure
    ? [`${execution.failure.code}: ${execution.failure.message} ${execution.failure.hint}`]
    : []),
  ...execution.finalization_errors.map((error) => `${error.code}: ${error.message} ${error.hint}`),
  ...(execution.grading_errors.length
    ? [
        `${String(execution.grading_errors.length)} grade${execution.grading_errors.length === 1 ? '' : 's'} unavailable`,
      ]
    : []),
];

export const criticalWarnings = (
  execution: ReportExecution,
  secrets: string[] | undefined,
): string[] => [...shortSecretWarning(secrets), ...executionWarnings(execution)];

const outcomeList = (summary: ReportExecution['summary']) =>
  [
    { label: 'passed', count: summary.passed, style: 'pass', icon: 'Check' },
    { label: 'failed', count: summary.failed, style: 'fail', icon: 'X' },
    { label: 'ungradable', count: summary.ungradable, style: 'issue', icon: 'Question' },
    ...(summary.errors
      ? [
          {
            label: 'errors',
            count: summary.errors,
            style: 'issue',
            icon: 'WarningCircle',
          } as const,
        ]
      : []),
    ...(summary.not_graded
      ? [
          {
            label: 'not graded',
            count: summary.not_graded,
            style: 'incomplete',
            icon: 'Question',
          } as const,
        ]
      : []),
  ] as const;

export const renderSummary = (execution: ReportExecution): string => {
  const scenarioCount = new Set(execution.trials.map((entry) => entry.scenario.id)).size;
  const outcomes = outcomeList(execution.summary);
  return `<div class="summary-row"><div>${outcomes.map((outcome) => `<span class="outcome ${outcome.style}" aria-label="${String(outcome.count)} ${outcome.label}">${icon(outcome.icon)}<strong aria-hidden="true">${String(outcome.count)}</strong></span>`).join('')}</div><div class="info-tip outcome-info"><button class="tooltip-trigger" aria-label="Trial outcome details" aria-describedby="outcome-details">${icon('Info')}</button><div class="popover" role="tooltip" id="outcome-details">${outcomes.map((outcome) => `<p>${String(outcome.count)} ${outcome.label}</p>`).join('')}<p>${String(scenarioCount)} cases, ${String(execution.agents.length)} harness/model configurations, ${String(execution.summary.total)} trials.</p></div></div></div>`;
};

export const renderWarnings = (execution: ReportExecution, warnings: string[]): string =>
  `<p>${String(execution.summary.failed)} failed trials</p><p>${String(execution.summary.ungradable)} could not be graded</p>${warnings
    .slice(0, 3)
    .map((warning) => `<p>${html(warning.slice(0, 180))}${warning.length > 180 ? '…' : ''}</p>`)
    .join(
      '',
    )}${warnings.length > 3 ? `<p>${String(warnings.length - 3)} more execution issues</p>` : ''}`;

export const renderInterface = (execution: ReportExecution): string =>
  `<div class="interface-segment" role="group" aria-label="Evaluated interface">${(['cli', 'mcp', 'plugin'] as const).map((kind) => `<button type="button" ${kind === execution.interface ? 'aria-pressed="true"' : 'disabled aria-pressed="false"'}>${kind.toUpperCase()}</button>`).join('')}</div>`;

const componentSummary = (candidate: ReportExecution['candidate'], format: string): string => {
  const { skills = [], mcp_servers = [], extensions = [] } = candidate.components ?? {};
  return ` <span class="candidate-name">${html(format)} / ${String(skills.length)} skills / ${String(mcp_servers.length)} declared MCP servers / ${String(extensions.length)} extensions</span>`;
};

export const renderCandidate = (execution: ReportExecution): string => {
  const { candidate } = execution;
  const version = html(`${candidate.name} ${candidate.version ?? ''}`.trim());
  return `${html(execution.name)} <span class="candidate-name">${version}</span>${candidate.format ? componentSummary(candidate, candidate.format) : ''}`;
};

export const renderColumns = (execution: ReportExecution, agentLogos: string[]): string =>
  execution.agents
    .map(
      (agent, index) =>
        `<th scope="col"><div class="client">${(agentLogos[index] ?? '').replace('<svg ', '<svg class="client-logo" aria-hidden="true" ')}${agentNames[agent.harness]}</div><div class="model">${html(agentModelLabel(agent))}</div></th>`,
    )
    .join('');

export const renderPagination = (execution: ReportExecution): string =>
  new Set(execution.trials.map((entry) => entry.scenario.id)).size > 10
    ? '<div class="pagination"><span id="count"></span><div><select id="page-size" aria-label="Cases per page"><option value="10">10 / page</option><option value="25">25 / page</option><option value="50">50 / page</option></select><button id="previous" aria-label="Previous page">‹</button><span id="page" aria-live="polite"></span><button id="next" aria-label="Next page">›</button></div></div>'
    : '';
