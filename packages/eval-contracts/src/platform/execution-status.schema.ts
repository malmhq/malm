import { z } from 'zod';
import {
  controllerFailureCauseSchema,
  controllerTrialFailureSchema,
} from './controller/failure.schema.ts';

export const executionStatusSchema = z.enum([
  'queued',
  'preparing',
  'running',
  'finalizing',
  'completed',
  'failed',
  'stopping',
  'cancelled',
  'unknown',
]);
const executionWaitCodes = ['awaiting_capture', 'awaiting_release'] as const;
export const executionWaitSchema = z
  .object({
    code: z.enum(executionWaitCodes),
    message: z.string().min(1).max(240),
    trials: z.number().int().positive(),
  })
  .strict();
const executionDetailWaitSchema = executionWaitSchema.extend({
  code: z.enum([...executionWaitCodes, 'awaiting_receipt', 'machine_capacity'] as const),
});
/** Why the controller holds queued trials: the binding resource and one trial's reservation. */
export const executionCapacityWaitSchema = z
  .object({
    limit: z.enum(['memory', 'disk', 'sandboxes']),
    per_trial_mib: z.number().int().positive().optional(),
    /** The organization's concurrent sandbox limit, when that is the binding resource. */
    limit_count: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.limit === 'sandboxes') {
      if (value.limit_count === undefined) {
        context.addIssue({
          code: 'custom',
          path: ['limit_count'],
          message: 'A sandbox capacity wait names the organization limit.',
        });
      }
      return;
    }
    if (value.per_trial_mib === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['per_trial_mib'],
        message: 'A memory or disk capacity wait names one trial reservation.',
      });
    }
  });
const executionCount = z.number().int().nonnegative();
const countTotal = (counts: Record<string, number>) =>
  Object.values(counts).reduce((sum, value) => sum + value, 0);
/** Every per-trial tally covers the selection; reviews never exceed it. */
const statusCountsMatch = (status: z.infer<typeof statusDetailCountsSchema>) => {
  const { total: reviews, ...reviewCounts } = status.automatic_reviews;
  const exact = [status.trials, status.capture, status.release, status.verdicts];
  return (
    exact.every((counts) => countTotal(counts) === status.total) &&
    countTotal(reviewCounts) === reviews &&
    reviews <= status.total
  );
};
export const executionStageSchema = z.enum([
  'queued',
  'preparing',
  'requested',
  'running',
  'stopping',
  'finalizing',
  'completed',
  'failed',
  'cancelled',
  'unknown',
]);
const statusDetailCountsSchema = z
  .object({
    observed_at: z.iso.datetime().nullable(),
    stage: executionStageSchema,
    total: executionCount,
    wait: executionDetailWaitSchema.nullable(),
    /** The recorded launch cause of each failed or incomplete trial, in selection order. */
    trial_failures: z.array(controllerTrialFailureSchema).max(256).default([]),
    /** Why preparation failed before any trial could start; null when it did not. */
    preparation_failure: controllerFailureCauseSchema.nullable().default(null),
    /** Why the controller ended the whole execution as failed; null when it did not. */
    execution_failure: controllerFailureCauseSchema.nullable().default(null),
    trials: z
      .object({
        queued: executionCount,
        preparing: executionCount,
        requested: executionCount,
        running: executionCount,
        stopping: executionCount,
        finalizing: executionCount,
        completed: executionCount,
        failed: executionCount,
        cancelled: executionCount,
        unknown: executionCount,
      })
      .strict(),
    automatic_reviews: z
      .object({
        total: executionCount,
        queued: executionCount,
        requested: executionCount,
        verified: executionCount,
        failed: executionCount,
        cancelled: executionCount,
        unknown: executionCount,
      })
      .strict(),
    verdicts: z
      .object({
        passed: executionCount,
        failed: executionCount,
        incomplete: executionCount,
      })
      .strict(),
    capture: z
      .object({
        complete: executionCount,
        pending: executionCount,
        unavailable: executionCount,
      })
      .strict(),
    release: z
      .object({
        verified: executionCount,
        pending_receipt: executionCount,
        not_started: executionCount,
        unreleased: executionCount,
        unverified: executionCount,
        released_unverified: executionCount,
      })
      .strict(),
    report: z
      .object({
        ready: z.boolean(),
        status: z.enum(['completed', 'failed', 'cancelled', 'unknown']).nullable(),
      })
      .strict(),
    timings: z
      .object({
        requested_at: z.iso.datetime().nullable(),
        started_at: z.iso.datetime().nullable(),
        captured_at: z.iso.datetime().nullable(),
        released_at: z.iso.datetime().nullable(),
        review_requested_at: z.iso.datetime().nullable().default(null),
        review_started_at: z.iso.datetime().nullable().default(null),
        review_committed_at: z.iso.datetime().nullable().default(null),
      })
      .strict(),
  })
  .strict();
export const executionStatusDetailSchema = statusDetailCountsSchema.superRefine(
  (status, context) => {
    if (!statusCountsMatch(status)) {
      context.addIssue({
        code: 'custom',
        message: 'Execution status counts must account for the selected attempts.',
      });
    }
  },
);
export const executionTrialProgressSchema = z
  .object({
    total: z.number().int().nonnegative(),
    queued: z.number().int().nonnegative(),
    preparing: z.number().int().nonnegative(),
    running: z.number().int().nonnegative(),
    finalizing: z.number().int().nonnegative(),
    stopping: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
    unknown: z.number().int().nonnegative(),
    retained: z.number().int().nonnegative(),
    requested_concurrency: z.number().int().positive().optional(),
    effective_concurrency: z.number().int().positive().optional(),
    admitted_pending: z.number().int().nonnegative().optional(),
    materialized: z.number().int().nonnegative().optional(),
    admission_blocker: z
      .object({ code: z.string(), message: z.string() })
      .strict()
      .nullable()
      .optional(),
  })
  .strict()
  .refine(
    (counts) =>
      counts.retained <= counts.total &&
      (counts.materialized === undefined || counts.materialized <= counts.total) &&
      (counts.admitted_pending === undefined || counts.admitted_pending <= counts.retained) &&
      executionStatusSchema.options.reduce((sum, status) => sum + counts[status], 0) ===
        counts.total,
    'Trial counts must account for the complete selection.',
  );

const stageProgressSchema = z
  .object({
    state: z.enum(['not_started', 'running', 'completed', 'failed', 'cancelled', 'not_run']),
    done: executionCount,
    total: executionCount,
    failed: executionCount,
    /** Why a `not_run` stage did not run. */
    reason: z.string().optional(),
  })
  .strict();
/** The three stages of one execution, in order. */
export const executionStagesSchema = z
  .object({
    trials: stageProgressSchema,
    review: stageProgressSchema,
    analysis: stageProgressSchema,
  })
  .strict();
/** The active stage, or `done` once analysis has ended. */
export const executionActiveStageSchema = z.enum(['trials', 'review', 'analysis', 'done']);
/** The grading result: `null` until review ends. */
export const executionVerdictSchema = z.enum(['passed', 'failed', 'incomplete']);
export const executionFailureSchema = z
  .object({
    stage: executionActiveStageSchema.exclude(['done']),
    code: z.string(),
    message: z.string(),
    next: z.string(),
  })
  .strict();
/** The execution's one analysis: its latest attempt, and the newest completed one (the latest itself once it completed). */
export const executionAnalysisSchema = z
  .object({
    id: z.uuid(),
    state: z.enum(['queued', 'preparing', 'running', 'completed', 'error', 'cancelled']),
    error: z.string().nullable(),
    last_success_id: z.uuid().nullable(),
  })
  .strict();
