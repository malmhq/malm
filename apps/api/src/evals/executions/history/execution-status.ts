import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { analysisStepSchema } from '@malm/eval-contracts';
import type {
  executionActiveStageSchema,
  executionFailureSchema,
  executionMarkSchema,
  executionStagesSchema,
  executionStatusDetailSchema,
  executionVerdictSchema,
} from '@malm/eval-contracts';
import type { Transaction } from '../../../database/connection.ts';
import { readStatusDetail } from './status-read.ts';
import {
  executionAnalysisRowSchema,
  executionAnalysisSuccessSchema,
  executionLatestAnalysisSchema,
  type statusDetailExecutionSchema,
} from './status.schema.ts';

type Execution = z.infer<typeof statusDetailExecutionSchema>;
type Detail = z.infer<typeof executionStatusDetailSchema>;
type Stages = z.infer<typeof executionStagesSchema>;
type StageState = Stages['trials']['state'];
type Failure = z.infer<typeof executionFailureSchema>;

type AnalysisRow = z.infer<typeof executionAnalysisRowSchema>;

const stageNames = ['trials', 'review', 'analysis'] as const;
const ended = new Set(['completed', 'failed', 'cancelled', 'not_run']);
/** Execution statuses that no longer change, so the verdict is final. */
export const settled = new Set(['completed', 'failed', 'cancelled', 'unknown']);

/** The latest analysis per reviewer, read with one query. */
const readAnalyses = async (client: Transaction, org: string, execution: string) =>
  (
    await client.execute(
      sql`SELECT DISTINCT ON (reviewer_index) reviewer_index,status,message FROM malm.analyses
        WHERE org_id=${org} AND execution_id=${execution}
        ORDER BY reviewer_index,created_at DESC,id DESC`,
    )
  ).rows.map((row) => executionAnalysisRowSchema.parse(row));

/** The execution's latest analysis, and the newest completed one for when the latest failed. */
const buildAnalysis = async (client: Transaction, org: string, execution: string) => {
  const [latest] = (
    await client.execute(
      sql`SELECT id,status,message,updated_at FROM malm.analyses WHERE org_id=${org} AND execution_id=${execution}
        ORDER BY created_at DESC,id DESC LIMIT 1`,
    )
  ).rows.map((row) => executionLatestAnalysisSchema.parse(row));
  if (!latest) {
    return null;
  }
  const [success] = (
    await client.execute(
      sql`SELECT id FROM malm.analyses WHERE org_id=${org} AND execution_id=${execution}
        AND status='completed' AND output IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1`,
    )
  ).rows;
  return {
    id: latest.id,
    state: latest.status,
    error: latest.status === 'error' ? (latest.message ?? 'The analysis failed.') : null,
    last_success_id: success ? executionAnalysisSuccessSchema.parse(success).id : null,
    // An unfinished row's message is its step; see recordAnalysisStep.
    step:
      latest.status === 'preparing' || latest.status === 'running'
        ? (analysisStepSchema.safeParse(latest.message).data ?? null)
        : null,
    updated_at: latest.updated_at,
  };
};

type Tally = {
  open: number;
  started: boolean;
  failed: number;
  cancelled: number;
  total: number;
};

const unfinishedState = (status: Execution['status']): StageState => {
  if (status === 'cancelled' || status === 'completed') {
    return status;
  }
  return status === 'failed' || status === 'unknown' ? 'failed' : 'running';
};

// An unfinished stage of a settled run ends as the run did; one that never began stays not_started.
const stageState = (execution: Execution, tally: Tally): StageState => {
  const { open, started, failed, cancelled, total } = tally;
  if (!started) {
    return execution.status === 'completed' ? 'completed' : 'not_started';
  }
  if (open === 0 && failed === total) {
    return 'failed';
  }
  if (open === 0) {
    return cancelled === total ? 'cancelled' : 'completed';
  }
  return unfinishedState(execution.status);
};

const reviewStage = (
  execution: Execution,
  { automatic_reviews: reviews, total }: Detail,
  open: number,
): Stages['review'] => {
  const progress = { done: reviews.verified, total, failed: reviews.failed };
  // A completed run whose reviewable trials never got a review did not grade them.
  if (execution.status === 'completed' && reviews.total === 0 && open > 0) {
    return {
      state: 'not_run',
      ...progress,
      reason: `The execution completed but none of its ${String(open)} reviewable trials was reviewed, so they have no verdict. Rerun the execution to review them.`,
    };
  }
  const tally = { open, started: reviews.total > 0, ...reviews, total: reviews.total };
  return { state: stageState(execution, tally), ...progress };
};

const analysisStageState = (shown: AnalysisRow[], running: boolean): StageState => {
  if (!shown.length) {
    return 'not_started';
  }
  if (running) {
    return 'running';
  }
  if (shown.some((row) => row.status === 'error')) {
    return 'failed';
  }
  return shown.some((row) => row.status === 'cancelled') ? 'cancelled' : 'completed';
};

const buildStages = (execution: Execution, detail: Detail, analyses: AnalysisRow[]): Stages => {
  const { trials, automatic_reviews: reviews, total } = detail;
  const trialsOpen = total - trials.completed - trials.failed - trials.cancelled;
  // A trial that failed or was cancelled has nothing to review.
  const reviewsOpen = Math.max(
    0,
    total -
      trials.failed -
      trials.cancelled -
      reviews.verified -
      reviews.failed -
      reviews.cancelled,
  );
  const analysisRunning = analyses.some((row) =>
    ['queued', 'preparing', 'running'].includes(row.status),
  );
  // While the run is unsettled an earlier failed analysis is history; see buildFailure.
  const shown = settled.has(execution.status)
    ? analyses
    : analyses.filter((row) => row.status !== 'error');
  const analysisFailed = shown.filter((row) => row.status === 'error').length;
  const analysisState = analysisStageState(shown, analysisRunning);
  return {
    trials: {
      state: stageState(execution, {
        open: trialsOpen,
        started: execution.status !== 'queued' && total > 0,
        failed: trials.failed,
        cancelled: trials.cancelled,
        total,
      }),
      done: trials.completed,
      total,
      failed: trials.failed,
    },
    review: reviewStage(execution, detail, reviewsOpen),
    analysis: {
      state: analysisState,
      done: shown.filter((row) => row.status === 'completed').length,
      total: shown.length,
      failed: analysisFailed,
    },
  };
};

const trialsFailed = (execution: Execution, detail: Detail) =>
  execution.status === 'failed' ||
  execution.status === 'unknown' ||
  (detail.total > 0 && detail.trials.failed === detail.total);

const buildFailure = (
  execution: Execution,
  detail: Detail,
  analyses: AnalysisRow[],
): Failure | null => {
  const cause =
    detail.preparation_failure ??
    detail.execution_failure ??
    (trialsFailed(execution, detail) ? detail.trial_failures[0] : undefined);
  if (cause) {
    return { stage: 'trials', code: cause.code, message: cause.message, next: cause.next };
  }
  // While a retry is unsettled the old analysis failure is history, not the current failure.
  const failedAnalysis = settled.has(execution.status)
    ? analyses.find((row) => row.status === 'error')
    : undefined;
  return failedAnalysis
    ? {
        stage: 'analysis',
        code: 'ANALYSIS_FAILED',
        message: failedAnalysis.message ?? 'The analysis failed.',
        next: `Run malm execution render --evaluation ${execution.evaluation_id} --execution ${execution.id} to regenerate the report; a new report starts a new analysis.`,
      }
    : null;
};

const activeStage = (
  execution: Execution,
  unfinished: (typeof stageNames)[number] | undefined,
  analysisRunning: boolean,
): z.infer<typeof executionActiveStageSchema> => {
  if (settled.has(execution.status)) {
    if (execution.status === 'completed') {
      return unfinished ?? 'done';
    }
    // A failed or cancelled run still has its analysis to finish; its other stages ended with it.
    return analysisRunning ? 'analysis' : 'done';
  }
  // An earlier analysis can have ended while the run still produces its replacement.
  return unfinished ?? 'analysis';
};

const runMark = (
  execution: Execution,
  verdict: z.infer<typeof executionVerdictSchema> | null,
  { total, verdicts: { passed } }: Detail,
): z.infer<typeof executionMarkSchema> => {
  if (verdict === null) {
    return execution.status === 'queued' ? 'queued' : 'running';
  }
  if (total === 0) {
    return 'unavailable';
  }
  if (passed === total) {
    return 'passed';
  }
  return passed * 2 < total ? 'failed' : 'mixed';
};

const reviewVerdict = ({
  failed,
  incomplete,
}: Detail['verdicts']): z.infer<typeof executionVerdictSchema> => {
  if (failed > 0) {
    return 'failed';
  }
  return incomplete > 0 ? 'incomplete' : 'passed';
};

/** The stage, stages, verdict, mark and failure of one execution, from its `status_detail` and analyses. */
export const buildExecutionStatus = (
  execution: Execution,
  detail: Detail,
  analyses: AnalysisRow[],
) => {
  const stages = buildStages(execution, detail, analyses);
  const names = stageNames;
  const stage = activeStage(
    execution,
    names.find((name) => !ended.has(stages[name].state)),
    stages.analysis.state === 'running',
  );
  const verdict =
    ended.has(stages.review.state) || settled.has(execution.status)
      ? reviewVerdict(detail.verdicts)
      : null;
  return {
    stage,
    stages,
    verdict,
    mark: runMark(execution, verdict, detail),
    failure: buildFailure(execution, detail, analyses),
  };
};

/** The one status object every execution read returns, built in one place from data the server already reads. */
export const readExecutionStatus = async (
  client: Transaction,
  scope: { org: string; evaluation: string; execution: Execution },
) => {
  const [detail, analyses, analysis] = await Promise.all([
    readStatusDetail(client, scope),
    readAnalyses(client, scope.org, scope.execution.id),
    buildAnalysis(client, scope.org, scope.execution.id),
  ]);
  return {
    status_detail: detail,
    analysis,
    ...buildExecutionStatus(scope.execution, detail, analyses),
  };
};
