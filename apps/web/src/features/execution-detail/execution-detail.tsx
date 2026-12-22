import { Card, CardContent, StatusMark } from '@malmhq/design-system';
import { ClockIcon } from '@phosphor-icons/react';

import { PageContainer, PageLoading } from '#/components/page-container';
import { HeaderChip, PageHeader } from '#/components/page-header';

import { DownloadResults } from '#/features/execution-detail/download-results';
import { errorMessage } from '#/lib/error-message';
import { ExecutionGrid } from '#/features/execution-detail/execution-grid';
import { aggregate, finishedGrid, runningGrid } from '#/features/execution-detail/grid';
import { useExecutionDetail } from '#/lib/execution-queries';
import { evaluationTitle, formatDate, formatDuration } from '#/lib/format';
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
    {summary === null ? null : <span className="text-sm text-muted-foreground">{summary}</span>}
    {duration === null ? null : <HeaderChip icon={<ClockIcon />}>{duration}</HeaderChip>}
    {requestedAt === null || requestedAt === undefined ? null : (
      <span className="text-sm text-muted-foreground">{formatDate(requestedAt)}</span>
    )}
  </>
);

type Detail = ReturnType<typeof useExecutionDetail>;

/** The finished grid when results exist, else the running grid; with the pass count of its cells. */
const viewOf = (
  execution: NonNullable<Detail['execution']['data']>,
  results: Detail['results']['data'],
  trials: Detail['trials']['data'],
  running: boolean,
) => {
  const finished = results ? finishedGrid(results.execution) : undefined;
  const live = running && trials ? runningGrid(execution, trials.items) : undefined;
  const cells = finished?.rows.flatMap((row) => row.cells) ?? [];
  const passedCells = cells.filter((cell) => cell.status === 'passed').length;
  return { finished, grid: finished ?? live, cells, passedCells };
};

const ExecutionBody = ({
  executionId,
  execution,
  results,
  trials,
  running,
}: Pick<Detail, 'results' | 'trials' | 'running'> & {
  executionId: string;
  execution: NonNullable<Detail['execution']['data']>;
}) => {
  const { config_snapshot: config, stages, failure, status_detail: detail } = execution;
  const { finished, grid, cells, passedCells } = viewOf(
    execution,
    results.data,
    trials.data,
    running,
  );
  const summary = summaryOf({
    finished: finished === undefined ? undefined : { passedCells, cells: cells.length },
    running,
    stages,
  });
  const download = results.data ? (
    <DownloadResults executionId={executionId} results={results.data} />
  ) : null;

  return (
    <PageContainer>
      <PageHeader
        action={download ? <div className="max-md:hidden">{download}</div> : undefined}
        backLabel="Executions"
        backTo="/executions"
        status={finished ? <StatusMark status={aggregate(passedCells, cells.length)} /> : undefined}
        title={evaluationTitle(config)}
      >
        <HeaderMeta
          duration={results.data ? durationOf(results.data) : null}
          requestedAt={detail?.timings.requested_at}
          summary={summary}
        />
      </PageHeader>
      {/* Figma gives the phone its own row for the button, under the header. */}
      {download ? <div className="md:hidden">{download}</div> : null}
      {failure ? <FailureCard failure={failure} /> : null}
      {results.isError ? <p role="alert">{errorMessage(results.error)}</p> : null}
      {trials.isError ? <p role="alert">{errorMessage(trials.error)}</p> : null}
      {grid ? <ExecutionGrid executionId={executionId} grid={grid} /> : null}
    </PageContainer>
  );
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
  return (
    <ExecutionBody
      execution={execution.data}
      executionId={executionId}
      results={results}
      running={running}
      trials={trials}
    />
  );
};
