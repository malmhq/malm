import type { executionStatusDetailSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import type { executionStatus } from './access.ts';

type StatusDetail = z.infer<typeof executionStatusDetailSchema>;

const counted = (entries: Array<readonly [string, number]>): string =>
  entries
    .filter(([, count]) => count > 0)
    .map(([name, count]) => `${String(count)} ${name}`)
    .join(', ');

const settledTrials = (status: StatusDetail): number =>
  status.trials.completed + status.trials.failed + status.trials.cancelled;

const trialCounts = (status: StatusDetail): string =>
  counted([
    ['running', status.trials.running],
    ['requested', status.trials.requested],
    ['preparing', status.trials.preparing],
    ['queued', status.trials.queued],
    ['stopping', status.trials.stopping],
    ['finalizing', status.trials.finalizing],
    ['failed', status.trials.failed],
    ['cancelled', status.trials.cancelled],
    ['uncertain', status.trials.unknown],
  ]) || 'no active trials';

const reviewCounts = (status: StatusDetail): string | null => {
  const reviews = status.automatic_reviews;
  if (reviews.total === 0) {
    return null;
  }
  const pending = reviews.queued + reviews.requested;
  const notVerified = reviews.failed + reviews.cancelled;
  return [
    `${String(reviews.verified)}/${String(reviews.total)} reviews verified`,
    pending > 0 ? `${String(pending)} pending` : '',
    reviews.unknown > 0 ? `${String(reviews.unknown)} uncertain` : '',
    notVerified > 0 ? `${String(notVerified)} not verified` : '',
  ]
    .filter(Boolean)
    .join(', ');
};

const waitText = (wait: NonNullable<StatusDetail['wait']>): string =>
  `${wait.message} (${String(wait.trials)} trials)`;

const reportState = (report: StatusDetail['report']): string => {
  if (!report.ready) {
    return 'Not ready';
  }
  return report.status && report.status !== 'completed' ? `Ready · ${report.status}` : 'Ready';
};

export const statusProgressLine = (status: StatusDetail): string => {
  return [
    `${status.stage}: ${String(settledTrials(status))}/${String(status.total)} trials done`,
    trialCounts(status),
    reviewCounts(status),
    status.wait ? waitText(status.wait) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');
};

export const failureCauseText = (cause: { code: string; message: string; next: string }) =>
  `${cause.code}: ${cause.message} Next: ${cause.next}`;

export const statusDetailFields = (status: StatusDetail): Array<readonly [string, string]> => {
  const reviews = reviewCounts(status);
  return [
    ['Stage', status.stage],
    [
      'Trials',
      `${String(settledTrials(status))}/${String(status.total)} done · ${trialCounts(status)}`,
    ],
    ...(reviews ? [['Reviews', reviews] as const] : []),
    ['Report', reportState(status.report)],
    ...(status.wait ? [['Waiting', waitText(status.wait)] as const] : []),
    ...(status.preparation_failure
      ? [['Preparation failed', failureCauseText(status.preparation_failure)] as const]
      : []),
    ...(status.execution_failure
      ? [['Execution failed', failureCauseText(status.execution_failure)] as const]
      : []),
  ];
};

type Status = ReturnType<typeof executionStatus>;
type StatusObject = {
  [K in 'stage' | 'stages' | 'verdict' | 'failure' | 'analysis']?: Status[K] | undefined;
};
type StageProgress = NonNullable<Status['stages']>['trials'];

const stageText = ({ state, done, total, failed, reason }: StageProgress): string => {
  if (state === 'not_started') {
    return 'not started';
  }
  if (state === 'not_run') {
    return `not run · ${reason ?? 'the stage did not run'}`;
  }
  return `${state} · ${String(done)}/${String(total)} done${failed ? ` · ${String(failed)} failed` : ''}`;
};

const analysisFields = (analysis: StatusObject['analysis']): Array<readonly [string, string]> =>
  analysis
    ? [
        ['Analysis ID', analysis.id],
        ...(analysis.step
          ? [['Analysis step', `${analysis.step} since ${analysis.updated_at}`] as const]
          : []),
        ...(analysis.error ? [['Analysis error', analysis.error] as const] : []),
        ...(analysis.last_success_id && analysis.last_success_id !== analysis.id
          ? [['Last successful analysis', analysis.last_success_id] as const]
          : []),
      ]
    : [];

/** The stage rows of the status object, for human output. */
export const stageFields = (status: StatusObject): Array<readonly [string, string]> => [
  ['Stage', status.stage ?? 'Not reported'],
  ...(status.stages
    ? [
        ['Trials', stageText(status.stages.trials)] as const,
        ['Review', stageText(status.stages.review)] as const,
        ['Analysis', stageText(status.stages.analysis)] as const,
      ]
    : []),
  ...analysisFields(status.analysis),
  ...(status.verdict ? [['Verdict', status.verdict] as const] : []),
  ...(status.failure
    ? [['Failure', `${status.failure.stage}: ${failureCauseText(status.failure)}`] as const]
    : []),
];
