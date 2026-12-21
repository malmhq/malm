import type { AggregateStatus } from '@malmhq/design-system';
import { StatusMark } from '@malmhq/design-system';
import { CircleNotchIcon, ClockIcon } from '@phosphor-icons/react';

import type { components } from '#/lib/api-schema.gen';

export type ExecutionListItem = components['schemas']['executionList']['items'][number];

const markFor = (verdict: ExecutionListItem['verdict']): AggregateStatus => {
  if (verdict === 'incomplete') {
    return 'mixed';
  }
  return verdict ?? 'unavailable';
};

/** The status mark of an execution: queued and running show a clock and a ring until there is a verdict. */
export const ExecutionStatus = ({ item }: { item: ExecutionListItem }) => {
  if (item.verdict === null && item.status === 'queued') {
    return <ClockIcon aria-label="Queued" className="text-muted-foreground size-5" />;
  }
  if (item.verdict === null && item.status === 'running') {
    return <CircleNotchIcon aria-label="Running" className="text-muted-foreground size-5" />;
  }
  return <StatusMark status={markFor(item.verdict)} size={20} />;
};
