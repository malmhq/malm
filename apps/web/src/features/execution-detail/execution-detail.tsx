import { CopyButton, ErrorState } from '@malmhq/design-system';
import { ClockIcon, CopyIcon } from '@phosphor-icons/react';
import { useCallback } from 'react';

import { ErrorScreen } from '#/components/error-screen';
import { StatusChip } from '#/components/executions/execution-status';
import { PageContainer, PageLoading } from '#/components/page-container';
import { PageHeader } from '#/components/page-header';

import { DownloadResults } from '#/features/execution-detail/download-results';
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
  finished: { passed: number; total: number } | undefined;
  running: boolean;
  stages: { trials: { done: number; total: number } } | undefined;
}) => {
  if (finished) {
    return `${String(finished.passed)}/${String(finished.total)} passed`;
  }
  if (running && stages) {
    return `Running: ${String(stages.trials.done)} of ${String(stages.trials.total)} trials done`;
  }
  return null;
};

const ExecutionFailed = ({
  failure,
}: {
  failure: { stage: string; code: string; message: string };
}) => {
  const details = `${failure.code}: ${failure.message}`;
  const log = useCallback(
    (node: HTMLDivElement | null) => {
      if (node !== null) {
        console.error(details);
      }
    },
    [details],
  );
  return (
    <div ref={log}>
      <ErrorState
        title="Run failed"
        line={failure.stage === 'trials' ? 'The trials did not finish.' : undefined}
        action={
          <CopyButton size="sm" value={details} variant="secondary">
            <CopyIcon aria-hidden />
            Copy error details
          </CopyButton>
        }
      />
    </div>
  );
};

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
  running: boolean,
) => {
  const finished = results ? finishedGrid(results.execution) : undefined;
  const live = running && execution.live ? runningGrid(execution) : undefined;
  const summary = summaryOf({
    finished:
      results && execution.status_detail
        ? {
            passed: execution.status_detail.verdicts.passed,
            total: execution.status_detail.total,
          }
        : undefined,
    running: running && execution.status !== 'queued',
    stages: execution.stages,
  });
  return { grid: finished ?? live, summary };
};

/** A finished run's p50 trial time, as in the executions list; else the elapsed time as of the last poll while it runs. */
const durationFor = (
  execution: NonNullable<Detail['execution']['data']>,
  results: Detail['results']['data'],
) => {
  if (results) {
    const { p50_duration_ms: p50 } = results.execution;
    return p50 === null || p50 === undefined ? null : formatDuration(p50);
  }
  return execution.status !== 'queued' && execution.live
    ? formatDuration(execution.live.elapsed_ms)
    : null;
};

const ExecutionBody = ({
  organizationId,
  executionId,
  execution,
  results,
  running,
}: Pick<Detail, 'results' | 'running'> & {
  organizationId: string;
  executionId: string;
  execution: NonNullable<Detail['execution']['data']>;
}) => {
  const { config_snapshot: config, failure, status_detail: detail } = execution;
  const { grid, summary } = viewOf(execution, results.data, running);
  const download = results.data ? (
    <DownloadResults executionId={executionId} orgId={organizationId} />
  ) : null;

  return (
    <PageContainer>
      <PageHeader
        action={download ? <div className="max-md:hidden">{download}</div> : undefined}
        backLabel="Executions"
        backTo="/executions"
        status={<StatusChip kind={execution.mark ?? 'unavailable'} />}
        title={evaluationTitle(config)}
      >
        <HeaderMeta
          duration={durationFor(execution, results.data)}
          requestedAt={detail?.timings.requested_at}
          summary={summary}
        />
      </PageHeader>
      {/* Figma gives the phone its own row for the button, under the header. */}
      {download ? <div className="md:hidden">{download}</div> : null}
      {failure && !grid ? <ExecutionFailed failure={failure} /> : null}
      {results.isError && !failure ? (
        <ErrorScreen error={results.error} retry={results.refetch} part="Results" />
      ) : null}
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
  const { execution, results, running } = useExecutionDetail(api, {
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
        <ErrorScreen error={execution.error} retry={execution.refetch} />
      </PageContainer>
    );
  }
  return (
    <ExecutionBody
      execution={execution.data}
      executionId={executionId}
      organizationId={organizationId}
      results={results}
      running={running}
    />
  );
};
