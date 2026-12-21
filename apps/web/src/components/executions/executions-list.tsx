import type { DataTableColumn } from '@malmhq/design-system';
import { Button, buttonVariants, DataTable } from '@malmhq/design-system';
import { ClockIcon, XIcon } from '@phosphor-icons/react';
import { getRouteApi, Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useCallback, useState } from 'react';
import { PageLoading } from '#/components/page-container';
import { AgentIcons } from '#/components/agent-icons';
import type { ExecutionListItem } from '#/components/executions/execution-status';
import { ExecutionStatus } from '#/components/executions/execution-status';
import { errorMessage } from '#/lib/error-message';
import type { paths } from '#/lib/api-schema.gen';
import { formatDate, formatDuration } from '#/lib/format';

type Item = ExecutionListItem;

const pageSize = 25;

type Query = NonNullable<paths['/v1/orgs/{orgId}/executions']['get']['parameters']['query']>;
export type ExecutionFilters = Pick<
  Query,
  'status' | 'agent' | 'scenario' | 'created_after' | 'created_before'
>;
interface Props {
  organizationId: string;
  evaluationId?: string | undefined;
  /** Date group headings; on by default. */
  grouped?: boolean | undefined;
  filters: ExecutionFilters;
}
interface Paging {
  cursor?: string | undefined;
  after?: string | undefined;
}

const root = getRouteApi('__root__');

const executionParams = (execution: string) => ({ execution });

const noFilters = {};
const dayMs = 86_400_000;
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** The Figma date groups: Today, Yesterday, Earlier this week, Last week, Earlier. */
const dateGroup = (createdAt: string) => {
  const today = startOfDay(new Date());
  const day = startOfDay(new Date(createdAt));
  const daysAgo = Math.round((today.getTime() - day.getTime()) / dayMs);
  const sinceMonday = (today.getDay() + 6) % 7;
  if (daysAgo <= 0) {
    return 'Today';
  }
  if (daysAgo === 1) {
    return 'Yesterday';
  }
  if (daysAgo <= sinceMonday) {
    return 'Earlier this week';
  }
  return daysAgo <= sinceMonday + 7 ? 'Last week' : 'Earlier';
};

const agentKinds = (item: Item) => item.agents.map((agent) => agent.kind);
const result = (item: Item, suffix = '') => {
  if (item.status === 'queued') {
    return 'Queued';
  }
  if (item.trials_passed === null) {
    return `${item.trials_done}/${item.trials_total} trials`;
  }
  return `${item.trials_passed}/${item.trials_total}${suffix}`;
};

const DurationChip = ({ time }: { time: string }) => (
  <span className="bg-muted inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium">
    <ClockIcon className="size-3.5" />
    {time}
  </span>
);

/** Mobile row: a card with the status mark and a wrapping meta line. */
const ExecutionRow = ({ item }: { item: Item }) => {
  const time = formatDuration(item.duration_ms);
  return (
    <li className="md:hidden">
      <Link
        to="/executions/$execution"
        params={executionParams(item.id)}
        className="hover:bg-muted/50 flex items-center gap-3 rounded-md p-3"
      >
        <ExecutionStatus status={item.status} verdict={item.verdict} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="min-w-0 truncate text-sm font-medium">
            {item.evaluation_name}
            {item.evaluation_version === null ? '' : ` ${item.evaluation_version}`}
          </div>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span>{result(item, ' passed')}</span>
            <AgentIcons kinds={agentKinds(item)} />
            {time === null ? null : <DurationChip time={time} />}
            <span>{formatDate(item.created_at)}</span>
          </div>
        </div>
      </Link>
    </li>
  );
};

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
    {...(name ? {} : { tabIndex: -1, 'aria-hidden': true })}
  >
    {children}
  </Link>
);

const columns: DataTableColumn<Item, unknown>[] = [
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

const rowId = (item: Item) => item.id;

const groupByDate = (items: Item[], grouped: boolean) => {
  const groups: { label: string; items: Item[] }[] = [];
  for (const item of items) {
    const label = grouped ? dateGroup(item.created_at) : '';
    const last = groups.at(-1);
    if (last?.label === label) {
      last.items.push(item);
    } else {
      groups.push({ label, items: [item] });
    }
  }
  return groups;
};

const NoResults = ({ filters }: { filters: ExecutionFilters }) => {
  const { status, agent, scenario } = filters;
  const query = [
    status && `status:${status}`,
    agent && `agent:${agent}`,
    scenario && `scenario:${scenario}`,
  ]
    .filter(Boolean)
    .join(' ');
  const filtered = Object.keys(filters).length > 0;
  return (
    <div className="flex flex-col items-center gap-1 py-4">
      <p className="flex h-14 items-center text-sm">
        {filtered
          ? `No executions match ${query ? `“${query}”` : 'these filters'}.`
          : 'No executions found.'}
      </p>
      {filtered ? (
        <Link
          to="/executions"
          search={noFilters}
          className={buttonVariants({ variant: 'secondary' })}
        >
          <XIcon />
          Clear filters
        </Link>
      ) : null}
    </div>
  );
};

/** One page of rows. "Load more" mounts the next page below, so the first request has no cursor. */
const ExecutionsPage = ({
  organizationId,
  evaluationId,
  grouped = true,
  filters,
  cursor,
  after,
}: Props & Paging) => {
  const { api } = root.useRouteContext();
  const [showNext, setShowNext] = useState(false);
  const showMore = useCallback(() => setShowNext(true), []);
  const query = api.useQuery('get', '/v1/orgs/{orgId}/executions', {
    params: {
      path: { orgId: organizationId },
      query: {
        ...filters,
        limit: pageSize,
        ...(evaluationId === undefined ? {} : { evaluation_id: evaluationId }),
        ...(cursor === undefined ? {} : { cursor }),
      },
    },
  });

  if (query.isPending) {
    return <PageLoading />;
  }
  if (query.isError) {
    return <p role="alert">{errorMessage(query.error)}</p>;
  }
  const { items, next_cursor: next } = query.data;
  if (items.length === 0 && cursor === undefined) {
    return <NoResults filters={filters} />;
  }
  const groups = groupByDate(items, grouped);
  const lastLabel = groups.at(-1)?.label;
  return (
    <>
      {groups.map(({ label, items: rows }, index) => (
        <section key={label}>
          {label === '' || (index === 0 && label === after) ? null : (
            <h2 className="text-muted-foreground px-2 pt-4 pb-1 text-xs md:px-4 md:pt-0 md:font-medium">
              {label}
            </h2>
          )}
          <DataTable
            className="max-md:hidden [&_thead]:sr-only"
            layout="columns"
            columns={columns}
            data={rows}
            getRowId={rowId}
          />
          <ul className="flex flex-col gap-1">
            {rows.map((item) => (
              <ExecutionRow key={item.id} item={item} />
            ))}
          </ul>
        </section>
      ))}
      {next !== null && showNext ? (
        <ExecutionsPage
          organizationId={organizationId}
          evaluationId={evaluationId}
          grouped={grouped}
          filters={filters}
          cursor={next}
          after={lastLabel}
        />
      ) : null}
      {next !== null && !showNext ? (
        <Button variant="outline" className="mt-4" onClick={showMore}>
          Load more
        </Button>
      ) : null}
    </>
  );
};

export const ExecutionsList = (props: Props) => <ExecutionsPage {...props} />;
