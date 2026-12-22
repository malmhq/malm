import { z } from 'zod';
import { trialSelectionManifestSchema } from '@malm/eval-contracts';

export const trialPageStateSchema = z.object({
  selection_manifest: trialSelectionManifestSchema.nullable(),
  materialized_count: z.coerce.number().int().nonnegative(),
  materialization_complete: z.boolean(),
});

export const liveCellSchema = z.object({
  scenario_id: z.string(),
  coding_agent_index: z.coerce.number(),
  trial_id: z.string(),
  status: z.enum(['queued', 'running']),
  trials_done: z.coerce.number(),
  trials_total: z.coerce.number(),
});

export const trialDurationRowSchema = z.object({ duration_ms: z.number().nullable() });
