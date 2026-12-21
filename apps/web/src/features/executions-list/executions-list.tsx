import { Badge, Button, Skeleton } from '@malmhq/design-system';
import { getRouteApi } from '@tanstack/react-router';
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

const statusVariant = (status: Item['status']) => {
  if (status === 'completed') {
    return 'success';
  }
  if (status === 'failed') {
    return 'destructive';
  }
  return inProgress.has(status) ? 'info' : 'secondary';
};

const duration = (ms: number | null) => {
  if (ms === null) {
    return '–';
  }
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

const progress = (item: Item) =>
  inProgress.has(item.status) || item.trials_passed === null
    ? `${item.trials_done}/${item.trials_total} trials`
    : `${item.trials_passed}/${item.trials_total} passed`;

const ExecutionRow = ({ item }: { item: Item }) => (
  <li>
    {/* A plain anchor until D8 adds the typed /executions/$executionId route. */}
    <a
      href={`/executions/${item.id}`}
      className="hover:bg-muted flex flex-wrap items-center justify-between gap-2 border-b p-4"
    >
      <div>
        <div className="font-medium">
          {item.evaluation_name}
          {item.evaluation_version === null ? '' : ` ${item.evaluation_version}`}
        </div>
        <div className="text-muted-foreground text-sm">
          {item.agents.map((agent) => `${agent.kind} ${agent.model}`).join(', ')}
        </div>
      </div>
      <div className="flex items-center gap-4 text-sm">
        <span>{progress(item)}</span>
        <span>{duration(item.duration_ms)}</span>
        <Badge variant={statusVariant(item.status)}>{item.status}</Badge>
      </div>
    </a>
  </li>
);

/** One page of rows. "Load more" mounts the next page below, so the first request has no cursor. */
const ExecutionsPage = ({ cursor }: { cursor?: string }) => {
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
    return <p className="text-muted-foreground p-8">No executions found.</p>;
  }
  return (
    <>
      <ul>
        {items.map((item) => (
          <ExecutionRow key={item.id} item={item} />
        ))}
      </ul>
      {next !== null && showNext ? <ExecutionsPage cursor={next} /> : null}
      {next !== null && !showNext ? (
        <Button variant="outline" className="m-4" onClick={showMore}>
          Load more
        </Button>
      ) : null}
    </>
  );
};

export const ExecutionsList = () => <ExecutionsPage />;
