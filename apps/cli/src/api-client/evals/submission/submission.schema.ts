import { z } from 'zod';
import { resourceIdSchema } from '@malm/contracts';
import {
  executionSubmissionSchema,
  sha256Schema,
  executionPreviewSchema,
  runGitSchema,
} from '@malm/eval-contracts';
import { setupBindingSchema } from '../setup/setup.schema.ts';

export const executeOptionsSchema = z
  .object({
    evaluation: resourceIdSchema,
    dryRun: z.boolean().default(false),
    trial: z.array(z.string().min(1).max(120)).default([]),
    receipt: z.string().min(1).optional(),
    resume: z.string().min(1).optional(),
    ...runGitSchema.shape,
  })
  .strict()
  .superRefine((value, context) => {
    const changed = value.receipt ?? value.commit ?? value.branch;
    if (value.resume && (changed !== undefined || value.dryRun || value.trial.length)) {
      context.addIssue({
        code: 'custom',
        message:
          'Resume only the original request, without new receipt, dry-run, trial, commit or branch flags.',
      });
    }
  });
/** A deleted fork has no head repository. */
const repository = z.object({ full_name: z.string() }).nullish();
/** The part of the GitHub Actions event payload that names a pull request head. */
export const githubEventSchema = z.object({
  pull_request: z.object({
    head: z.object({ sha: z.string(), ref: z.string(), repo: repository }),
    base: z.object({ repo: repository }).optional(),
  }),
});
export const previewSchema = executionPreviewSchema;
export const submissionReceiptSchema = setupBindingSchema
  .extend({
    schema_version: z.literal(1),
    evaluation_id: resourceIdSchema,
    request: executionSubmissionSchema,
    request_sha256: sha256Schema,
    created_at: z.iso.datetime(),
    execution_id: resourceIdSchema.optional(),
  })
  .strict();
