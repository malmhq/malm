import { Badge } from '@malmhq/design-system';
import type { DataTableColumn } from '@malmhq/design-system';

import type { components } from '#/lib/api-schema.gen';

export type Evaluation = components['schemas']['evaluationList']['items'][number];
type Status = NonNullable<Evaluation['last_execution_status']>;

const statusVariants: Record<Status, 'success' | 'destructive' | 'info' | 'secondary'> = {
  queued: 'info',
  preparing: 'info',
  running: 'info',
  finalizing: 'info',
  completed: 'success',
  failed: 'destructive',
  stopping: 'secondary',
  cancelled: 'secondary',
  unknown: 'secondary',
};

export const columns: DataTableColumn<Evaluation, unknown>[] = [
  {
    accessorKey: 'name',
    header: 'Evaluation',
    meta: { rowHeader: true },
    cell: ({ row }) => (
      // shortcut: a plain link because the evaluation route (D6) is not in the route tree yet; use Link once it lands.
      <a href={`/evaluations/${row.original.id}`}>{row.original.name}</a>
    ),
  },
  {
    id: 'scenario_count',
    header: 'Scenarios',
    cell: ({ row }) =>
      `${String(row.original.scenario_count)} ${row.original.scenario_count === 1 ? 'scenario' : 'scenarios'}`,
  },
  {
    id: 'agents',
    header: 'Agents',
    cell: ({ row }) =>
      row.original.agents.map((agent) => `${agent.kind} ${agent.model}`).join(', '),
  },
  {
    id: 'last_execution',
    header: 'Status',
    cell: ({ row }) =>
      row.original.last_execution_status === null ? (
        'Never run'
      ) : (
        <Badge variant={statusVariants[row.original.last_execution_status]}>
          {row.original.last_execution_status}
        </Badge>
      ),
  },
  {
    id: 'last_executed_at',
    header: 'Last executed',
    cell: ({ row }) =>
      row.original.last_executed_at === null
        ? '–'
        : new Date(row.original.last_executed_at).toLocaleString('en-US', {
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
          }),
  },
];
