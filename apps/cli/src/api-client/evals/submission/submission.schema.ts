import { z } from 'zod';
import { resourceIdSchema } from '@malm/contracts';
import {
  executionSubmissionSchema,
  sha256Schema,
  executionPreviewSchema,
  executionBlockerSchema,
  runGitSchema,
} from '@malm/eval-contracts';
import { setupBindingSchema } from '../setup/setup.schema.ts';

export const executeOptionsSchema = z
  .object({
    evaluation: resourceIdSchema,
    dryRun: z.boolean().default(false),
    trial: z.array(z.string().min(1).max(120)).default([]),
    package: z.string().min(1).optional(),
    packageFile: z.string().min(1).optional(),
    mcpUrl: z.string().min(1).optional(),
    receipt: z.string().min(1).optional(),
    resume: z.string().min(1).optional(),
    ...runGitSchema.shape,
  })
  .strict()
  .superRefine((value, context) => {
    const { receipt, dryRun, trial, commit, branch, package: spec, packageFile, mcpUrl } = value;
    const changes = [receipt, dryRun, trial.length, commit, branch, spec, packageFile, mcpUrl];
    if (value.resume && changes.some(Boolean)) {
      context.addIssue({
        code: 'custom',
        message:
          'Resume only the original request, without new receipt, dry-run, trial, build, commit or branch flags.',
      });
    }
  })
  .superRefine((value, context) => {
    if ([value.package, value.packageFile, value.mcpUrl].filter(Boolean).length > 1) {
      context.addIssue({
        code: 'custom',
        message: 'Give only one of --package, --package-file or --mcp-url.',
      });
    }
    if (value.packageFile && value.dryRun) {
      context.addIssue({
        code: 'custom',
        message: '--package-file uploads the file, so it cannot be used with --dry-run.',
      });
    }
  });
/** How a server without run builds refuses a request that carries one. */
export const unknownBuildFieldSchema = z.object({
  fields: z.array(z.object({ keys: z.array(z.string()).optional() })),
});
/** The only part of a packed package.json the CLI reads. */
export const packedManifestSchema = z.object({ version: z.unknown() });
/** A deleted fork has no head repository. */
const repository = z.object({ full_name: z.string() }).nullish();
/** The part of the GitHub Actions event payload that names a pull request head. */
export const githubEventSchema = z.object({
  pull_request: z.object({
    head: z.object({ sha: z.string(), ref: z.string(), repo: repository }),
    base: z.object({ repo: repository }).optional(),
  }),
});
/** A 0.8.0 server sends no fix and no `models_not_checked`, and the CLI ships before the server. */
export const previewSchema = executionPreviewSchema.extend({
  blockers: z.array(executionBlockerSchema.partial({ fix: true })),
  models_not_checked: z.array(z.string()).default([]),
});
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
