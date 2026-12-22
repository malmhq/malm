import { Card, CardContent } from '@malmhq/design-system';
import { ClockIcon } from '@phosphor-icons/react';

import { ExecutionStatus } from '#/components/executions/execution-status';
import { PageContainer, PageLoading } from '#/components/page-container';
import { PageHeader } from '#/components/page-header';

import { DownloadResults } from '#/features/execution-detail/download-results';
import { errorMessage } from '#/lib/error-message';
import { ExecutionGrid } from '#/features/execution-detail/execution-grid';
import { finishedGrid, runningGrid } from '#/features/execution-detail/grid';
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

const FailureCard = ({ failure }: { failure: { message: string } }) => (
  <Card>
    <CardContent role="alert">{failure.message}</CardContent>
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
  <div className="flex flex-wrap items-center gap-3">
    {summary === null ? null : <span className="text-sm text-muted-foreground">{summary}</span>}
    {duration === null ? null : (
      <span className="flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs font-medium">
        <ClockIcon className="size-3.5 text-muted-foreground" />
        {duration}
      </span>
    )}
    {requestedAt === null || requestedAt === undefined ? null : (
      <span className="text-sm text-muted-foreground">{formatDate(requestedAt)}</span>
    )}
  </div>
);

type Detail = ReturnType<typeof useExecutionDetail>;

/** The finished grid when results exist, else the running grid; with the line under the title. */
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
  const summary = summaryOf({
    finished: finished === undefined ? undefined : { passedCells, cells: cells.length },
    running: running && execution.status !== 'queued',
    stages: execution.stages,
  });
  return { grid: finished ?? live, summary };
};

/** The stored run's duration, else the elapsed time as of the last poll while it runs. */
const durationFor = (
  execution: NonNullable<Detail['execution']['data']>,
  results: Detail['results']['data'],
  updatedAt: number,
) => {
  if (results) {
    return durationOf(results);
  }
  return execution.status !== 'queued' && execution.stage !== 'done'
    ? formatDuration(updatedAt - Date.parse(execution.created_at))
    : null;
};

const ExecutionBody = ({
  executionId,
  execution,
  results,
  trials,
  running,
  updatedAt,
}: Pick<Detail, 'results' | 'trials' | 'running'> & {
  updatedAt: number;
  executionId: string;
  execution: NonNullable<Detail['execution']['data']>;
}) => {
  const { config_snapshot: config, failure, status_detail: detail } = execution;
  const { grid, summary } = viewOf(execution, results.data, trials.data, running);
  const download = results.data ? (
    <DownloadResults executionId={executionId} results={results.data} />
  ) : null;

  return (
    <PageContainer>
      <PageHeader
        action={download ? <div className="max-md:hidden">{download}</div> : undefined}
        backLabel="Executions"
        backTo="/executions"
        status={
          <ExecutionStatus
            stage={execution.stage}
            status={execution.status}
            trials_passed={detail?.verdicts.passed ?? null}
            verdict={execution.verdict ?? null}
          />
        }
        title={evaluationTitle(config)}
      >
        <HeaderMeta
          duration={durationFor(execution, results.data, updatedAt)}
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
      updatedAt={execution.dataUpdatedAt}
    />
  );
};
