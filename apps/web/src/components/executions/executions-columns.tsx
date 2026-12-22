import type { DataTableColumn } from '@malmhq/design-system';
import { ClockIcon } from '@phosphor-icons/react';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { AgentIcons } from '#/components/agent-icons';
import type { ExecutionListItem } from '#/components/executions/execution-status';
import { ExecutionStatus } from '#/components/executions/execution-status';
import { formatDate, formatDuration } from '#/lib/format';

type Item = ExecutionListItem;

export const executionParams = (execution: string) => ({ execution });

export const agentKinds = (item: Item) => item.agents.map((agent) => agent.kind);
export const result = (item: Item, suffix = '') => {
  if (item.status === 'queued') {
    return 'Queued';
  }
  if (item.trials_passed === null) {
    return `${item.trials_done}/${item.trials_total} trials`;
  }
  return `${item.trials_passed}/${item.trials_total}${suffix}`;
};

export const DurationChip = ({ time }: { time: string }) => (
  <span className="bg-muted inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium">
    <ClockIcon className="size-3.5" />
    {time}
  </span>
);

/** A desktop cell: the whole row is a link, so every cell links; only the name is focusable. */
const CellLink = ({
  item,
  name,
  children,
}: {
  item: Item;
  name?: boolean;
  children: ReactNode;
}) => (
  <Link
    to="/executions/$execution"
    params={executionParams(item.id)}
    className="flex h-full items-center"
    {...(name === true ? {} : { tabIndex: -1, 'aria-hidden': true })}
  >
    {children}
  </Link>
);

export const columns: DataTableColumn<Item, never>[] = [
  {
    id: 'status',
    header: 'Status',
    cell: ({ row }) => (
      <CellLink item={row.original}>
        <ExecutionStatus status={row.original.status} verdict={row.original.verdict} />
      </CellLink>
    ),
    meta: { headerClassName: 'sr-only', cellClassName: 'w-10' },
  },
  {
    id: 'name',
    header: 'Evaluation',
    cell: ({ row: { original: item } }) => (
      <CellLink item={item} name>
        {item.evaluation_name}
        {item.evaluation_version === null ? '' : ` ${item.evaluation_version}`}
      </CellLink>
    ),
    meta: { headerClassName: 'sr-only', cellClassName: 'text-sm' },
  },
  {
    id: 'result',
    header: 'Result',
    cell: ({ row }) => <CellLink item={row.original}>{result(row.original)}</CellLink>,
    meta: { headerClassName: 'sr-only', cellClassName: 'w-24 text-sm' },
  },
  {
    id: 'agents',
    header: 'Agents',
    cell: ({ row }) => (
      <CellLink item={row.original}>
        <AgentIcons kinds={agentKinds(row.original)} />
      </CellLink>
    ),
    meta: {
      headerClassName: 'sr-only',
      cellClassName: 'w-26 truncate text-sm',
    },
  },
  {
    id: 'duration',
    header: 'Duration',
    cell: ({ row }) => {
      const time = formatDuration(row.original.duration_ms);
      return (
        <CellLink item={row.original}>
          {time === null ? null : <DurationChip time={time} />}
        </CellLink>
      );
    },
    meta: { headerClassName: 'sr-only', cellClassName: 'w-33' },
  },
  {
    id: 'date',
    header: 'Date',
    cell: ({ row }) => (
      <CellLink item={row.original}>{formatDate(row.original.created_at)}</CellLink>
    ),
    meta: { headerClassName: 'sr-only', cellClassName: 'w-42 text-sm' },
  },
];

export const rowId = (item: Item) => item.id;
