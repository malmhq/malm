import type { AggregateStatus } from '@malmhq/design-system';
import { StatusMark } from '@malmhq/design-system';
import { CircleNotchIcon, ClockIcon } from '@phosphor-icons/react';

import type { components } from '#/lib/api-schema.gen';

export type ExecutionListItem = components['schemas']['executionList']['items'][number];

/** The mark of one trial result. */
export const resultMarks: Record<
  components['schemas']['executionResultsResponse']['execution']['trials'][number]['result'],
  AggregateStatus
> = {
  passed: 'passed',
  failed: 'failed',
  ungradable: 'unassessable',
  error: 'unavailable',
  not_graded: 'unavailable',
};

/** The mark of one review grade. */
export const gradeMarks: Record<
  components['schemas']['executionResultsResponse']['execution']['trials'][number]['reviews'][number]['grade'],
  AggregateStatus
> = {
  passed: 'passed',
  failed: 'failed',
  ungradable: 'unassessable',
  pending: 'unassessable',
  error: 'unavailable',
};

const markFor = (verdict: ExecutionListItem['verdict']): AggregateStatus => {
  if (verdict === 'incomplete') {
    return 'mixed';
  }
  return verdict ?? 'unavailable';
};

/** The status mark of an execution: queued and running show a clock and a ring until there is a verdict. */
export const ExecutionStatus = ({
  status,
  verdict,
}: Pick<ExecutionListItem, 'status' | 'verdict'>) => {
  if (verdict === null && status === 'queued') {
    return <ClockIcon aria-label="Queued" className="text-muted-foreground size-5" />;
  }
  if (verdict === null && status === 'running') {
    return <CircleNotchIcon aria-label="Running" className="text-muted-foreground size-5" />;
  }
  return <StatusMark status={markFor(verdict)} size={20} />;
};
