import { z } from 'zod';
import type { forwardedReviewModelSchema } from './forwarding/model.schema.ts';
import type { EvalAgent } from '@malm/eval-contracts';

export const reviewBackendResultSchema = z
  .object({
    status: z.enum(['completed', 'error', 'timed_out', 'cancelled']),
    output: z.string(),
    usage: z.record(z.string(), z.json()),
    logs: z.array(z.string()),
    error: z.string().nullable(),
    retryable: z.boolean().optional(),
  })
  .strict();

/** A failed `execFile` of the provider review helper. */
export const helperExitSchema = z.object({ stderr: z.string() });

/** The helper's last line when the provider refused; only these reasons are safe to show. */
export const providerRefusalSchema = z.object({
  code: z.enum(['SANDBOX_PROVIDER_KEY_REJECTED', 'SANDBOX_PROVIDER_QUOTA_EXCEEDED']),
  error: z.string(),
});

/** What a run's review machine answers to one review. */
export const machineAnswerSchema = z.union([
  z.object({ reply: z.json() }),
  z.object({ error: z.string(), code: z.string().optional() }),
]);

export const reviewRuntimeSchema = z
  .object({
    image_id: z.string(),
    client_version: z.string(),
    rewardkit_version: z.literal('0.2.3'),
  })
  .strict();

export const reviewExecutionInputSchema = z.custom<{
  executionId?: string;
  runtime: z.infer<typeof reviewRuntimeSchema>;
  reviewer: EvalAgent;
  snapshot: string;
  prompt: string;
  schema: z.core.JSONSchema.JSONSchema;
  credential: string;
  forwardedModel?: z.infer<typeof forwardedReviewModelSchema>;
  /** A directory the Docker daemon can see, for scratch mounts; defaults to the host temp dir. */
  scratchRoot?: string;
  /**
   * The private plan login a reviewer receives: a local container mounts it read-only, a
   * provider sandbox gets it by upload. Its presence means the reviewer runs on the plan with no API key.
   */
  planLogin?: string;
  reasoningEffort?: 'high' | null;
  signal?: AbortSignal;
  submissions?: {
    count: number;
    schema: z.core.JSONSchema.JSONSchema;
    onSubmission: (index: number, output: string) => Promise<void>;
  };
}>();
export type ReviewBackendResult = z.infer<typeof reviewBackendResultSchema>;
export type ReviewRuntime = z.infer<typeof reviewRuntimeSchema>;
export type ReviewExecutionInput = z.infer<typeof reviewExecutionInputSchema>;
