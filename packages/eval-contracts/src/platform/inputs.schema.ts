import { savedCheckpointLimits } from './capture/limits.ts';
import { z } from 'zod';
import { resourceIdSchema } from '@malm/contracts';

export const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);
export const checkpointReferenceSchema = z
  .object({
    key: z.string().min(1),
    bytes: z.number().int().positive().max(savedCheckpointLimits.metadata),
    sha256: sha256Schema,
  })
  .strict();
/** Hidden names plugin formats require; other dotfiles stay out of uploads. */
export const pluginDotNames = new Set([
  '.claude-plugin',
  '.codex-plugin',
  '.mcp.json',
  '.lsp.json',
]);
/** Env templates hold no secrets by convention, so they upload although other .env names never do. */
export const envTemplateNames = new Set(['.env.example', '.env.sample', '.env.template']);
const excludedNames = new Set([
  '.git',
  '.malm',
  'node_modules',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.ssh',
  '.aws',
]);
/** Names no plugin or project snapshot loads: dependencies, generated storage and credentials. */
export const excludedFromSnapshot = (name: string) =>
  excludedNames.has(name) || /^\.env(?:\.|$)/u.test(name) || /\.(?:pem|key|p12|pfx)$/iu.test(name);
const plainName = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
/** Wheel and tarball versions carry a "+" for local build metadata; no other input may. */
const packageName = /^[A-Za-z0-9][A-Za-z0-9._+-]*\.(?:tgz|whl)$/u;
const safeName = (part: string, isFile: boolean) =>
  plainName.test(part) ||
  pluginDotNames.has(part) ||
  (isFile && (packageName.test(part) || envTemplateNames.has(part)));
export const inputPathSchema = z
  .string()
  .min(1)
  .max(240)
  .refine(
    (value) =>
      value
        .split('/')
        .every(
          (part, index, parts) =>
            safeName(part, index === parts.length - 1) &&
            !['node_modules', '.git', '.env', 'credentials.json', 'auth.json'].includes(part),
        ),
    'Only regular declared files with safe relative paths are accepted.',
  );
export const inputFileSchema = z
  .object({
    path: inputPathSchema,
    bytes: z.number().int().nonnegative(),
    sha256: sha256Schema,
    /** Set when the file had an executable bit, so plugin hooks and binaries keep it. */
    executable: z.literal(true).optional(),
  })
  .strict();
/** The largest packed package one run may upload. */
export const BUILD_UPLOAD_MAX_BYTES = 128 * 1024 ** 2;
export const inputPlanRequestSchema = z
  .object({
    expected_revision: z.number().int().positive(),
    files: z.array(inputFileSchema),
    /** A build tested by one run: it never becomes the evaluation's inputs. */
    build: z.literal(true).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const [file] = value.files;
    if (
      value.build &&
      (value.files.length !== 1 ||
        !file ||
        !/\.(?:tgz|whl)$/u.test(file.path) ||
        file.bytes === 0 ||
        file.bytes > BUILD_UPLOAD_MAX_BYTES)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'A build upload is one .tgz or .whl file of at most 128 MiB.',
      });
    }
    if (new Set(value.files.map((file) => file.path)).size !== value.files.length) {
      context.addIssue({
        code: 'custom',
        message: 'Input paths must be unique.',
      });
    }
  });
export const inputUploadPlanSchema = z
  .object({
    id: resourceIdSchema,
    revision: z.number().int().positive(),
    expires_at: z.iso.datetime(),
    state: z.enum(['open', 'sealed']),
    files: z.array(inputFileSchema),
    completed: z.array(z.number().int().min(0)),
    build: z.literal(true).optional(),
  })
  .strict()
  .superRefine((plan, context) => {
    if (
      new Set(plan.files.map((file) => file.path)).size !== plan.files.length ||
      new Set(plan.completed).size !== plan.completed.length ||
      plan.completed.some((index) => index >= plan.files.length)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Upload plan inventory or completion indexes are invalid.',
      });
    }
  });
export const inputManifestSchema = z
  .object({
    schema_version: z.literal(1),
    org_id: resourceIdSchema,
    evaluation_id: resourceIdSchema,
    revision: z.number().int().positive(),
    upload_id: resourceIdSchema,
    files: z.array(inputFileSchema.extend({ key: z.string().min(1) }).strict()),
  })
  .strict();
export const inputReferenceSchema = z
  .object({
    key: z.string().min(1),
    sha256: sha256Schema,
    bytes: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
