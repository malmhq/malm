import type { AggregateStatus } from '@malmhq/design-system';
import { StatusMark } from '@malmhq/design-system';

import type { components } from '#/lib/api-schema.gen';

export type ExecutionListItem = components['schemas']['executionList']['items'][number];

const markFor = (verdict: ExecutionListItem['verdict']): AggregateStatus => {
  if (verdict === 'incomplete') {
    return 'mixed';
  }
  return verdict ?? 'unavailable';
};

/** The status mark of an execution: its verdict once there is one, else the unavailable mark. */
export const ExecutionStatus = ({ item }: { item: ExecutionListItem }) => (
  <StatusMark status={markFor(item.verdict)} size={20} />
);
