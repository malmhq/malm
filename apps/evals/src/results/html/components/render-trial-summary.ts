import { escapeHtml as html, type ReportTrial } from '../state/html-format.ts';
import { scenarioResultLabel } from '../../../grading/shared/scenario-result.ts';
import { hasNoMatchingCall } from './render-requirement-details.ts';
import { icon } from '../icons.ts';

type GradedTrial = ReportTrial & { grade: NonNullable<ReportTrial['grade']> };

const failedReason = (entry: GradedTrial): string => {
  const findings = entry.grade.checks.findings;
  const failed = findings.filter((finding) => finding.verdict === 'fail');
  const failedReviews = entry.grade.reviews.filter((review) => review.grade === 'failed');
  if (
    failed.length &&
    !failedReviews.length &&
    failed.every(
      (finding) =>
        hasNoMatchingCall(finding) &&
        (entry.scenario.requirements ?? []).some(
          (requirement) => requirement.id === finding.requirement_id && requirement.kind === 'mcp',
        ),
    )
  ) {
    return 'Required MCP calls were not recorded';
  }
  const failedParts = [
    failed.length
      ? `${String(failed.length)} of ${String(findings.length)} configured checks failed.`
      : '',
    failedReviews.length ? `${String(failedReviews.length)} AI-reviewed expectations failed.` : '',
  ];
  return failedParts.filter(Boolean).join(' ');
};

const ungradableReason = (entry: GradedTrial): string => {
  const unresolved = [];
  if (entry.grade.checks.findings.some((finding) => finding.verdict === 'ungradable')) {
    unresolved.push('Automated checks lack sufficient evidence.');
  }
  if (entry.grade.reviews.some((review) => review.grade === 'ungradable')) {
    unresolved.push('Independent review lacks sufficient evidence to verify an expectation.');
  }
  return unresolved.join(' ');
};

const gradedReason = (entry: GradedTrial): string => {
  if (entry.result === 'passed') {
    return entry.grade.reviews.length
      ? 'Every configured check and AI-reviewed expectation passed.'
      : 'Every configured check passed.';
  }
  if (entry.result === 'failed') {
    return failedReason(entry);
  }
  if (entry.result === 'ungradable') {
    return ungradableReason(entry);
  }
  if (entry.result === 'error') {
    return 'The grader encountered an error while assessing this trial.';
  }
  return 'This trial has not been graded.';
};

export const resultReason = (entry: ReportTrial): string => {
  if (entry.interruption) {
    return entry.interruption.message;
  }
  if (entry.trial.status === 'failed' || entry.grade?.basis?.task_outcome === 'failed') {
    return 'Trial execution failed. Inspect the execution evidence before retrying.';
  }
  if (!entry.grade) {
    return 'No grade is available for this trial.';
  }
  return gradedReason({ ...entry, grade: entry.grade });
};

export type RetainedTaskUsage = {
  input_tokens: number;
  cache_tokens: number | null;
  output_tokens: number;
};

const count = (value: number | null | undefined): string =>
  value == null ? 'Unavailable' : value.toLocaleString('en-US');

const reviewStatusLabel = (judging: ReportTrial['judging']): string => {
  if (judging.status === 'pending' && judging.evidence_ready_at) {
    return 'Awaiting independent grading';
  }
  return judging.status === 'error' ? 'Failed' : judging.status;
};

const interfaceCallsLabel = (entry: ReportTrial): string => {
  const callCount = entry.grade?.checks.interface_calls;
  if (!callCount || callCount.coverage === 'unavailable') {
    return 'Unavailable';
  }
  return `${html(callCount.confirmed_calls)}${callCount.coverage === 'complete' ? '' : ' or more'}`;
};

const taskOutcomeRow = (entry: ReportTrial): string => {
  const taskOutcome = entry.grade?.basis?.task_outcome;
  return taskOutcome ? `<div><dt>Task</dt><dd>${html(taskOutcome)}</dd></div>` : '';
};

const resultClassOf = (result: ReportTrial['result']): string => {
  if (result === 'passed') {
    return 'pass';
  }
  return result === 'failed' ? 'fail' : 'issue';
};

const taskUsage = (entry: ReportTrial) =>
  'steps' in entry.evidence.harbor ? entry.evidence.harbor.steps.task?.usage : undefined;

const usageRows = (entry: ReportTrial, retainedUsage?: RetainedTaskUsage): string[][] => {
  const usageSource = retainedUsage ?? taskUsage(entry);
  const input = usageSource?.input_tokens;
  const output = usageSource?.output_tokens;
  const total = input != null && output != null ? input + output : null;
  return [
    ['Total tokens', count(total)],
    ['Input', count(input)],
    ['Of which cached', count(usageSource?.cache_tokens)],
    ['Output', count(output)],
  ];
};

export const renderTrialSummary = (
  entry: ReportTrial,
  retained: { usage?: RetainedTaskUsage; toolCalls?: number } = {},
): string => {
  const { trial, result } = entry;
  const usage = usageRows(entry, retained.usage);
  return `<section class="trial-overview">
    <p class="result-line ${resultClassOf(result)}">${html(scenarioResultLabel[result])}</p>
    <dl class="execution-facts">
      <div><dt>Execution</dt><dd>${html(trial.status.charAt(0).toUpperCase() + trial.status.slice(1))}</dd></div>
      ${taskOutcomeRow(entry)}
      <div><dt>Independent review</dt><dd>${html(reviewStatusLabel(entry.judging))}: ${html(entry.judging.completed)} of ${html(entry.judging.required)} completed</dd></div>
      <div><dt>Tool calls</dt><dd>${count(retained.toolCalls)}</dd></div>
      <div><dt>Interface calls</dt><dd>${interfaceCallsLabel(entry)}</dd></div>
    </dl>
    <section class="task-usage"><h3>Task usage <span class="info-tip"><button type="button" class="tooltip-trigger" aria-label="About task usage" aria-describedby="${html(trial.trial_id)}-usage-tip">${icon('Info')}</button><span class="popover" role="tooltip" id="${html(trial.trial_id)}-usage-tip">Task execution only. Excludes agent observations. Cached tokens are included in input.</span></span></h3>
    <dl>${usage.map(([label, value]) => `<div><dt>${html(label)}</dt><dd>${html(value)}</dd></div>`).join('')}</dl></section>
  </section>`;
};
