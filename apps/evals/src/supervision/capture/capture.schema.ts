import { z } from 'zod';
import {
  checkResultsSchema,
  sha256Schema,
  checkpointResultManifestSchema,
  controllerCaptureCollectionSchema,
} from '@malm/eval-contracts';

export const trialCollectionSchema = controllerCaptureCollectionSchema;
export type TrialCollection = z.infer<typeof trialCollectionSchema>;
export const rawDiagnosticPolicySchema = z.enum([
  'included_when_available',
  'omitted_missing_redaction_values',
]);
export const currentRevisionSchema = z.object({ revision: z.uuid() }).strict();
export const resultManifestSchema = checkpointResultManifestSchema;
export const frozenCheckSchema = z
  .object({
    version: z.literal(1),
    task_execution_id: z.uuid(),
    task_outcome: z.enum(['completed', 'failed', 'cancelled']),
    evidence_sha256: sha256Schema,
    checks: checkResultsSchema,
    limitations: z.array(z.string()),
  })
  .strict();
export const captureFailureSchema = z.enum([
  'TRIAL_CHECKPOINT_INCOMPLETE',
  'TRIAL_CHECKPOINT_SCOPE_INVALID',
]);
export class CaptureError extends Error {
  constructor(
    readonly code: z.infer<typeof captureFailureSchema>,
    phase?: 'invocation' | 'execution' | 'result' | 'trial' | 'grading' | 'recovery' | 'publish',
    /** What went wrong, in one short line: never evidence content. */
    readonly reason?: string,
  ) {
    super(
      `Worker evidence capture failed: ${code}${phase ? ` during ${phase}` : ''}${reason ? ` (${reason})` : ''}. Preserve the native evidence.`,
    );
    this.name = 'CaptureError';
  }
}

export const trialCheckpointIncomplete = () => new CaptureError('TRIAL_CHECKPOINT_INCOMPLETE');

export const trialCheckpointScopeInvalid = (reason?: string) =>
  new CaptureError('TRIAL_CHECKPOINT_SCOPE_INVALID', undefined, reason);
