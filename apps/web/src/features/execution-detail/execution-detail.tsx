import { Card, CardContent, StatusMark } from '@malmhq/design-system';

import { HeaderChip, PageHeader } from '#/components/page-header';

import { DownloadResults } from '#/features/execution-detail/download-results';
import { errorMessage } from '#/features/execution-detail/error-message';
import { ExecutionGrid } from '#/features/execution-detail/execution-grid';
import { aggregate, finishedGrid, runningGrid } from '#/features/execution-detail/grid';
import { useExecutionDetail } from '#/lib/execution-queries';
import { formatDate, formatDuration } from '#/lib/format';
import type { createApiClient } from '#/lib/api-client';

const summaryOf = ({
  finished,
  running,
  stages,
}: {
  finished: { passedCells: number; cells: number } | undefined;
  running: boolean;
  stages: { trials: { done: number; total: number } } | undefined;
}) => {
  if (finished) {
    return `${String(finished.passedCells)}/${String(finished.cells)} passed`;
  }
  if (running && stages) {
    return `Running: ${String(stages.trials.done)} of ${String(stages.trials.total)} trials done`;
  }
  return null;
};

export const ExecutionDetail = ({
  api,
  organizationId,
  executionId,
}: {
  api: ReturnType<typeof createApiClient>;
  organizationId: string;
  executionId: string;
}) => {
  const { execution, results, trials, running } = useExecutionDetail(api, {
    orgId: organizationId,
    executionId,
  });

  if (execution.isPending) {
    return <p className="p-8">Loading execution…</p>;
  }
  if (execution.isError) {
    return <p className="p-8">{errorMessage(execution.error)}</p>;
  }
  const { config_snapshot: config, stages, failure, status_detail: detail } = execution.data;
  const requestedAt = detail?.timings.requested_at;
  const finished = results.data ? finishedGrid(results.data.execution) : undefined;
  const live = running && trials.data ? runningGrid(execution.data, trials.data.items) : undefined;
  const grid = finished ?? live;
  const cells = finished?.rows.flatMap((row) => row.cells) ?? [];
  const passedCells = cells.filter((cell) => cell.status === 'passed').length;

  const summary = summaryOf({
    finished: finished ? { passedCells, cells: cells.length } : undefined,
    running,
    stages,
  });
  const duration = results.data
    ? formatDuration(
        Date.parse(results.data.execution.finished_at ?? results.data.generated_at) -
          Date.parse(results.data.execution.created_at),
      )
    : null;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 p-4 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <PageHeader
          backLabel="Executions"
          backTo="/executions"
          status={
            finished ? <StatusMark status={aggregate(passedCells, cells.length)} /> : undefined
          }
          title={config.name}
        >
          {summary ? <HeaderChip>{summary}</HeaderChip> : null}
          {duration ? <HeaderChip>{duration}</HeaderChip> : null}
          {requestedAt ? <HeaderChip>{formatDate(requestedAt)}</HeaderChip> : null}
        </PageHeader>
        {results.data ? <DownloadResults executionId={executionId} results={results.data} /> : null}
      </div>
      {failure ? (
        <Card>
          <CardContent role="alert">
            {failure.message} {failure.next}
          </CardContent>
        </Card>
      ) : null}
      {results.isError ? <p role="alert">{errorMessage(results.error)}</p> : null}
      {trials.isError ? <p role="alert">{errorMessage(trials.error)}</p> : null}
      {grid ? <ExecutionGrid executionId={executionId} grid={grid} /> : null}
    </div>
  );
};
