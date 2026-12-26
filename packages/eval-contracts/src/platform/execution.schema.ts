import { z } from 'zod';
import { actorSchema, resourceIdSchema, traceparentSchema } from '@malm/contracts';
import { trialSelectionManifestSchema } from './selection/manifest.schema.ts';
import { executionVisibilitySchema } from './publication/publication.schema.ts';
import { executionIssues } from './execution-issues.ts';
import {
  npmSourceSchema,
  packageSourceSchema,
  pypiSourceSchema,
  remoteUrl,
} from '../config/eval-source.schema.ts';
import { hostedEvalConfigSchema } from './evaluation.schema.ts';
import { runGitSchema } from './run-git.schema.ts';
import {
  inputReferenceSchema,
  sha256Schema,
  checkpointReferenceSchema,
  inputPathSchema,
} from './inputs.schema.ts';

import { gradeSchema } from '../results/grade.schema.ts';
import { trialRecordSchema } from '../execution/trial-record.schema.ts';
import {
  executionStatusSchema,
  executionStatusDetailSchema,
  executionStagesSchema,
  executionActiveStageSchema,
  executionVerdictSchema,
  executionMarkSchema,
  executionFailureSchema,
  executionAnalysisSchema,
} from './execution-status.schema.ts';

const mcpUrlBuildSchema = z.object({ kind: z.literal('mcp-url'), url: remoteUrl }).strict();
/** A packed package uploaded for one run with a build upload plan. */
const uploadBuildSchema = z
  .object({
    kind: z.literal('upload'),
    upload_id: resourceIdSchema,
    version: packageSourceSchema.shape.version,
  })
  .strict();
/** A build tested by this run only; the saved evaluation keeps its own. */
export const executionBuildSchema = z.discriminatedUnion('kind', [
  npmSourceSchema,
  pypiSourceSchema,
  mcpUrlBuildSchema,
  uploadBuildSchema,
]);
export type ExecutionBuild = z.infer<typeof executionBuildSchema>;
export const executionSelectionSchema = z
  .object({
    trials: z.array(z.string().min(1).max(120)).min(1).optional(),
    build: executionBuildSchema.optional(),
  })
  .strict();
export const executionSubmissionSchema = executionSelectionSchema
  .extend({
    evaluation_id: resourceIdSchema,
    request_id: resourceIdSchema,
    expected_revision: z.number().int().positive(),
    input_sha256: sha256Schema,
    ...runGitSchema.shape,
  })
  .strict();
export const trialSelectionSchema = z
  .object({
    trial_id: z.string(),
    scenario_id: z.string(),
    coding_agent_index: z.number().int().nonnegative(),
    repetition: z.number().int().positive(),
    attempt: z.number().int().positive(),
  })
  .strict();
export const executionGradeRequestSchema = z
  .object({
    request_id: resourceIdSchema,
    expected_revision: z.number().int().positive().max(2147483646),
    baseline_sha256: sha256Schema,
    trials: z
      .array(trialRecordSchema.pick({ trial_id: true, attempt: true }).strict())
      .min(1)

      .refine(
        (trials) => new Set(trials.map((trial) => trial.trial_id)).size === trials.length,
        'Select each saved trial only once.',
      ),
  })
  .strict();
export const executionRenderRequestSchema = executionGradeRequestSchema.extend({
  trials: z
    .array(executionGradeRequestSchema.shape.trials.element)

    .refine(
      (trials) => new Set(trials.map((trial) => trial.trial_id)).size === trials.length,
      'Select each saved trial only once.',
    ),
});
const workRequestBaseSchema = z
  .object({
    request_id: resourceIdSchema,
    request_hash: sha256Schema,
    action_revision: z.number().int().positive(),
    state: z.enum(['queued', 'assigned', 'started', 'finished', 'failed', 'cancelled']),
    requested_by: actorSchema,
    requested_at: z.iso.datetime(),
    traceparent: traceparentSchema.optional(),
  })
  .strict();
export const executeWorkRequestSchema = workRequestBaseSchema
  .extend({ action: z.literal('execute') })
  .strict();
export const gradeWorkRequestSchema = workRequestBaseSchema
  .extend({
    action: z.literal('grade'),
    baseline: z
      .object({ manifest_sha256: sha256Schema, checkpoint: checkpointReferenceSchema })
      .strict(),
    grading_revisions: z
      .array(
        trialRecordSchema
          .pick({ trial_id: true, attempt: true })
          .extend({
            grade_id: gradeSchema.shape.grade_id,
            created_at: gradeSchema.shape.created_at,
          })
          .strict(),
      )
      .min(1)

      .refine(
        (trials) =>
          new Set(trials.map((trial) => trial.trial_id)).size === trials.length &&
          new Set(trials.map((trial) => trial.grade_id)).size === trials.length,
        'Grading requires unique trials and grade revisions.',
      ),
  })
  .strict();
export const renderWorkRequestSchema = gradeWorkRequestSchema
  .extend({
    action: z.literal('render'),
    grading_revisions: z.array(gradeWorkRequestSchema.shape.grading_revisions.element).max(0),
  })
  .strict();
export const reviewWorkRequestSchema = gradeWorkRequestSchema
  .extend({
    action: z.literal('judge'),
    grading_revisions: z
      .array(
        gradeWorkRequestSchema.shape.grading_revisions.element
          .extend({
            source_state: z.object({ path: inputPathSchema, sha256: sha256Schema }).strict(),
          })
          .strict(),
      )
      .min(1)

      .refine(
        (trials) =>
          new Set(trials.map((trial) => trial.trial_id)).size === trials.length &&
          new Set(trials.map((trial) => trial.grade_id)).size === trials.length,
        'Judging requires unique trials and grade revisions.',
      ),
  })
  .strict();
export const rerunWorkRequestSchema = workRequestBaseSchema
  .extend({
    action: z.literal('rerun'),
    baseline: gradeWorkRequestSchema.shape.baseline,
    rerun_trials: z
      .array(trialSelectionSchema.extend({ attempt: z.number().int().min(2).max(2147483647) }))
      .min(1)

      .refine(
        (trials) => new Set(trials.map((trial) => trial.trial_id)).size === trials.length,
        'Select each rerun trial only once.',
      ),
  })
  .strict();

export const workRequestSchema = z.discriminatedUnion('action', [
  executeWorkRequestSchema,
  gradeWorkRequestSchema,
  renderWorkRequestSchema,
  reviewWorkRequestSchema,
  rerunWorkRequestSchema,
]);
export const executionResourcesSchema = z
  .object({
    concurrency: z.number().int().positive(),
    cpu_millis: z.number().int().positive(),
    memory_mib: z.number().int().positive(),
    disk_mib: z.number().int().positive(),
    pids: z.number().int().positive(),
    timeout_seconds: z.number().int().nonnegative(),
  })
  .strict();
export const preparationStageSchema = z.enum(['starting', 'building-image', 'completed']);
export const preparationProgressEventSchema = z
  .object({ stage: preparationStageSchema, started_at: z.iso.datetime() })
  .strict();
export const executionProgressSchema = preparationProgressEventSchema
  .extend({
    request_id: resourceIdSchema,
    observed_at: z.iso.datetime(),
  })
  .strict();
export const executionObservationSchema = z
  .object({
    observed_at: z.iso.datetime(),
    progress: executionProgressSchema.nullable(),
    uncertainty_reason: z
      .enum(['worker_contact_expired', 'evidence_capture_pending', 'cause_unknown'])
      .nullable(),
    capture: z.enum(['complete', 'pending', 'unavailable']),
    capture_issue: z
      .enum(['TRIAL_CHECKPOINT_INCOMPLETE', 'TRIAL_CHECKPOINT_SCOPE_INVALID'])
      .nullable(),
    release: z.enum(['acknowledged', 'released_unverified', 'unverified']),
  })
  .strict();
const liveStatus = z.enum(['queued', 'running']);
const liveSchema = z
  .object({
    elapsed_ms: z.number().int().nonnegative(),
    cells: z.array(
      z
        .object({
          scenario_id: z.string(),
          coding_agent_index: z.number().int().nonnegative(),
          /** The cell's first trial. */
          trial_id: z.string(),
          status: liveStatus,
          trials_done: z.number().int().nonnegative(),
          trials_total: z.number().int().positive(),
        })
        .strict(),
    ),
    scenarios: z.array(z.object({ scenario_id: z.string(), status: liveStatus }).strict()),
  })
  .strict();

export const executionSchema = z
  .object({
    id: resourceIdSchema,
    status_detail: executionStatusDetailSchema.optional(),
    stage: executionActiveStageSchema.optional(),
    stages: executionStagesSchema.optional(),
    verdict: executionVerdictSchema.nullable().optional(),
    mark: executionMarkSchema.optional(),
    failure: executionFailureSchema.nullable().optional(),
    analysis: executionAnalysisSchema.nullable().optional(),
    /** Cancel responses only: whether a queued or running analysis was asked to stop. */
    analysis_cancel_requested: z.boolean().optional(),
    org_id: resourceIdSchema,
    evaluation_id: resourceIdSchema,
    visibility: executionVisibilitySchema,
    config_snapshot: hostedEvalConfigSchema,
    /** Only on a run made before agents named a harness, model and host: its sealed config hash. */
    sealed_config_sha256: sha256Schema.optional(),
    input_manifest: inputReferenceSchema,
    selected_trials: z.array(trialSelectionSchema),
    selection_manifest: trialSelectionManifestSchema.optional(),
    status: executionStatusSchema,
    work_request: workRequestSchema,
    resources: executionResourcesSchema,
    worker_id: resourceIdSchema.nullable(),
    cancel_requested_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
    observation: executionObservationSchema.optional(),
    /** Live counts for a run that is not done yet. */
    live: liveSchema.optional(),
  })
  .strict()
  .superRefine((execution, context) => {
    for (const issue of executionIssues(execution)) {
      context.addIssue({ code: 'custom', ...issue });
    }
  });
