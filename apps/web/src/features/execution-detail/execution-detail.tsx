import { Card, CardContent, StatusMark } from '@malmhq/design-system';
import { Clock } from '@phosphor-icons/react';

import { PageContainer, PageLoading } from '#/components/page-container';
import { HeaderChip, PageHeader } from '#/components/page-header';

import { DownloadResults } from '#/features/execution-detail/download-results';
import { errorMessage } from '#/lib/error-message';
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

const durationOf = ({
  execution,
  generated_at,
}: {
  execution: { created_at: string; finished_at?: string | null };
  generated_at: string;
}) =>
  formatDuration(
    Date.parse(execution.finished_at ?? generated_at) - Date.parse(execution.created_at),
  );

const FailureCard = ({ failure }: { failure: { message: string; next: string } }) => (
  <Card>
    <CardContent role="alert">
      {failure.message} {failure.next}
    </CardContent>
  </Card>
);

const HeaderMeta = ({
  summary,
  duration,
  requestedAt,
}: {
  summary: string | null;
  duration: string | null;
  requestedAt: string | null | undefined;
}) => (
  <>
    {summary ? <span className="text-muted-foreground text-sm">{summary}</span> : null}
    {duration ? <HeaderChip icon={<Clock />}>{duration}</HeaderChip> : null}
    {requestedAt ? (
      <span className="text-muted-foreground text-sm">{formatDate(requestedAt)}</span>
    ) : null}
  </>
);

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
    return (
      <PageContainer>
        <PageLoading />
      </PageContainer>
    );
  }
  if (execution.isError) {
    return (
      <PageContainer>
        <p role="alert">{errorMessage(execution.error)}</p>
      </PageContainer>
    );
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
  const duration = results.data ? durationOf(results.data) : null;

  return (
    <PageContainer>
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <PageHeader
          backLabel="Executions"
          backTo="/executions"
          status={
            finished ? <StatusMark status={aggregate(passedCells, cells.length)} /> : undefined
          }
          title={config.name}
        >
          <HeaderMeta duration={duration} requestedAt={requestedAt} summary={summary} />
        </PageHeader>
        {results.data ? <DownloadResults executionId={executionId} results={results.data} /> : null}
      </div>
      {failure ? <FailureCard failure={failure} /> : null}
      {results.isError ? <p role="alert">{errorMessage(results.error)}</p> : null}
      {trials.isError ? <p role="alert">{errorMessage(trials.error)}</p> : null}
      {grid ? <ExecutionGrid executionId={executionId} grid={grid} /> : null}
    </PageContainer>
  );
};
