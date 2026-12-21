import { Button, buttonVariants, Skeleton } from '@malmhq/design-system';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import type { components } from '#/lib/api-schema.gen';

type Item = components['schemas']['executionList']['items'][number];

const pageSize = 25;
const route = getRouteApi('/_authenticated/executions/');

const inProgress = new Set<Item['status']>([
  'queued',
  'preparing',
  'running',
  'finalizing',
  'stopping',
]);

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

const formatDate = (createdAt: string) =>
  new Date(createdAt).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const duration = (ms: number | null) => {
  if (ms === null) {
    return null;
  }
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

const result = (item: Item) => {
  if (item.status === 'queued') {
    return 'Queued';
  }
  if (item.trials_passed === null) {
    return `${item.trials_done}/${item.trials_total} trials`;
  }
  return `${item.trials_passed}/${item.trials_total}`;
};

/** The 22px status square: the verdict once there is one, else the run state. */
const statusSquare = (item: Item) => {
  if (item.verdict === 'passed') {
    return { glyph: '✓', className: 'bg-success', label: 'Passed' };
  }
  if (item.verdict === 'failed') {
    return { glyph: '✕', className: 'bg-destructive', label: 'Failed' };
  }
  if (item.verdict === 'incomplete') {
    return { glyph: '!', className: 'bg-warning', label: 'Incomplete' };
  }
  return inProgress.has(item.status) && item.status !== 'queued'
    ? { glyph: '●', className: 'bg-info', label: 'Running' }
    : { glyph: '○', className: 'bg-muted', label: item.status };
};

const ExecutionRow = ({ item }: { item: Item }) => {
  const square = statusSquare(item);
  const time = duration(item.duration_ms);
  return (
    <li>
      {/* A plain anchor until D8 adds the typed /executions/$execution route. */}
      <a
        href={`/executions/${item.id}`}
        className="hover:bg-muted/50 flex items-center gap-3 rounded-md p-3 md:px-2 md:py-0"
      >
        <span
          role="img"
          aria-label={square.label}
          className={`flex size-5.5 shrink-0 items-center justify-center rounded-md text-xs ${square.className}`}
        >
          {square.glyph}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1 md:h-16 md:flex-row md:items-center md:gap-0">
          <div className="min-w-0 flex-1 truncate text-sm md:p-2">
            {item.evaluation_name}
            {item.evaluation_version === null ? '' : ` ${item.evaluation_version}`}
          </div>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs md:contents">
            <span className="md:text-foreground md:w-24 md:p-2 md:text-sm">{result(item)}</span>
            <span className="md:w-26 md:truncate md:p-2 md:text-sm">
              {item.agents.map((agent) => agent.kind).join(', ')}
            </span>
            <span className="md:w-33 md:p-2">
              {time === null ? null : (
                <span className="bg-muted text-foreground inline-block rounded-md px-2 py-1 text-xs font-medium">
                  {time}
                </span>
              )}
            </span>
            <span className="md:w-42 md:p-2 md:text-sm">{formatDate(item.created_at)}</span>
          </div>
        </div>
      </a>
    </li>
  );
};

/** One page of rows. "Load more" mounts the next page below, so the first request has no cursor. */
const ExecutionsPage = ({
  cursor,
  after,
}: {
  cursor?: string | undefined;
  after?: string | undefined;
}) => {
  const { api, organizationId } = route.useRouteContext();
  const search = route.useSearch();
  const [showNext, setShowNext] = useState(false);
  const showMore = useCallback(() => setShowNext(true), []);
  const query = api.useQuery('get', '/v1/orgs/{orgId}/executions', {
    params: {
      path: { orgId: organizationId },
      query: { ...search, limit: pageSize, ...(cursor === undefined ? {} : { cursor }) },
    },
  });

  if (query.isPending) {
    return <Skeleton className="m-8 h-48" />;
  }
  if (query.isError) {
    return <p className="p-8">Could not load executions.</p>;
  }
  const { items, next_cursor: next } = query.data;
  if (items.length === 0 && cursor === undefined) {
    const filtered = Object.keys(search).length > 0;
    return (
      <div className="flex flex-col items-center gap-1 py-4">
        <p className="text-muted-foreground flex h-14 items-center text-sm">
          {filtered ? 'No executions match these filters.' : 'No executions found.'}
        </p>
        {filtered ? (
          <Link
            to="/executions"
            search={noFilters}
            className={buttonVariants({ variant: 'secondary' })}
          >
            Clear filters
          </Link>
        ) : null}
      </div>
    );
  }
  const groups: { label: string; items: Item[] }[] = [];
  for (const item of items) {
    const label = dateGroup(item.created_at);
    const last = groups.at(-1);
    if (last?.label === label) {
      last.items.push(item);
    } else {
      groups.push({ label, items: [item] });
    }
  }
  const lastLabel = groups.at(-1)?.label;
  return (
    <>
      {groups.map(({ label, items: rows }, index) => (
        <section key={label}>
          {index === 0 && label === after ? null : (
            <h2 className="text-muted-foreground px-2 pt-4 pb-1 text-xs font-medium md:px-4">
              {label}
            </h2>
          )}
          <ul className="flex flex-col gap-1">
            {rows.map((item) => (
              <ExecutionRow key={item.id} item={item} />
            ))}
          </ul>
        </section>
      ))}
      {next !== null && showNext ? <ExecutionsPage cursor={next} after={lastLabel} /> : null}
      {next !== null && !showNext ? (
        <Button variant="outline" className="mt-4" onClick={showMore}>
          Load more
        </Button>
      ) : null}
    </>
  );
};

export const ExecutionsList = () => <ExecutionsPage />;
