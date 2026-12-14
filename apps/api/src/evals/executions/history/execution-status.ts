import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import type {
  executionFailureSchema,
  executionStagesSchema,
  executionStatusDetailSchema,
} from '@malm/eval-contracts';
import type { Transaction } from '../../../database/connection.ts';
import { readStatusDetail } from './status-read.ts';
import { executionAnalysisRowSchema, type statusDetailExecutionSchema } from './status.schema.ts';

type Execution = z.infer<typeof statusDetailExecutionSchema>;
type Detail = z.infer<typeof executionStatusDetailSchema>;
type Stages = z.infer<typeof executionStagesSchema>;
type StageState = Stages['trials']['state'];
type Failure = z.infer<typeof executionFailureSchema>;

type AnalysisRow = z.infer<typeof executionAnalysisRowSchema>;

const ended = new Set(['completed', 'failed', 'cancelled']);

/** The latest analysis per reviewer, read with one query. */
const readAnalyses = async (client: Transaction, org: string, execution: string) =>
  (
    await client.execute(
      sql`SELECT DISTINCT ON (reviewer_index) reviewer_index,status,message FROM malm.analyses
        WHERE org_id=${org} AND execution_id=${execution}
        ORDER BY reviewer_index,created_at DESC,id DESC`,
    )
  ).rows.map((row) => executionAnalysisRowSchema.parse(row));

const stageState = (execution: Execution, open: number, started: boolean): StageState => {
  const { status } = execution;
  if (status === 'completed') {
    return status;
  }
  if (!started) {
    return 'not_started';
  }
  return status === 'failed' || status === 'cancelled'
    ? status
    : open === 0
      ? 'completed'
      : 'running';
};

const buildStages = (execution: Execution, detail: Detail, analyses: AnalysisRow[]): Stages => {
  const { trials, automatic_reviews: reviews, total } = detail;
  const trialsOpen = total - trials.completed - trials.failed - trials.cancelled;
  const reviewsOpen = total - reviews.verified - reviews.failed - reviews.cancelled;
  const analysisRunning = analyses.some((row) =>
    ['queued', 'preparing', 'running'].includes(row.status),
  );
  const analysisFailed = analyses.filter((row) => row.status === 'error').length;
  const analysisState: StageState = !analyses.length
    ? 'not_started'
    : analysisRunning
      ? 'running'
      : analysisFailed
        ? 'failed'
        : analyses.some((row) => row.status === 'cancelled')
          ? 'cancelled'
          : 'completed';
  return {
    trials: {
      state: stageState(execution, trialsOpen, execution.status !== 'queued' && total > 0),
      done: trials.completed,
      total,
      failed: trials.failed,
    },
    review: {
      state: stageState(execution, reviewsOpen, reviews.total > 0),
      done: reviews.verified,
      total,
      failed: reviews.failed,
    },
    analysis: {
      state: analysisState,
      done: analyses.filter((row) => row.status === 'completed').length,
      total: analyses.length,
      failed: analysisFailed,
    },
  };
};

const buildFailure = (
  execution: Execution,
  detail: Detail,
  analyses: AnalysisRow[],
): Failure | null => {
  const cause =
    detail.preparation_failure ??
    detail.execution_failure ??
    (execution.status === 'failed' ? detail.trial_failures[0] : undefined);
  if (cause) {
    return { stage: 'trials', code: cause.code, message: cause.message, next: cause.next };
  }
  const failedAnalysis = analyses.find((row) => row.status === 'error');
  return failedAnalysis
    ? {
        stage: 'analysis',
        code: 'ANALYSIS_FAILED',
        message: failedAnalysis.message ?? 'The analysis failed.',
        next: `Run malm analysis start --evaluation ${execution.evaluation_id} --execution ${execution.id} --reviewer ${String(failedAnalysis.reviewer_index)} --replace --dry-run to preview a fresh analysis.`,
      }
    : null;
};

/** The stage, stages, verdict and failure of one execution, from its `status_detail` and analyses. */
export const buildExecutionStatus = (
  execution: Execution,
  detail: Detail,
  analyses: AnalysisRow[],
) => {
  const stages = buildStages(execution, detail, analyses);
  const names = ['trials', 'review', 'analysis'] as const;
  const stage =
    execution.status === 'failed' || execution.status === 'cancelled'
      ? 'done'
      : (names.find((name) => !ended.has(stages[name].state)) ?? 'done');
  const { verdicts } = detail;
  return {
    stage,
    stages,
    verdict: !(ended.has(stages.review.state) || ended.has(execution.status))
      ? null
      : verdicts.failed > 0
        ? ('failed' as const)
        : verdicts.incomplete > 0
          ? ('incomplete' as const)
          : ('passed' as const),
    failure: buildFailure(execution, detail, analyses),
  };
};

/** The one status object every execution read returns, built in one place from data the server already reads. */
export const readExecutionStatus = async (
  client: Transaction,
  scope: { org: string; evaluation: string; execution: Execution },
) => {
  const detail = await readStatusDetail(client, scope);
  const analyses = await readAnalyses(client, scope.org, scope.execution.id);
  return {
    status_detail: detail,
    ...buildExecutionStatus(scope.execution, detail, analyses),
  };
};
