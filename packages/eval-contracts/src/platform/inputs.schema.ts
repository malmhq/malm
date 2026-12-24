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
/** Names no input may hold: dependencies, Git and Malm data, and credential stores. */
const refusedParts = new Set([
  'node_modules',
  '.git',
  '.malm',
  '.npmrc',
  '.yarnrc.yml',
  '.pypirc',
  '.netrc',
  '.ssh',
  '.aws',
  'credentials.json',
  'auth.json',
]);
// No traversal, absolute or empty segment, backslash, control or text-direction character, and no
// double quote (an E2B upload renames it); any other name is a file.
const safeName = (part: string) =>
  part !== '' && part !== '.' && part !== '..' && !/[\p{Cc}\p{Bidi_Control}\\"]/u.test(part);
const refusedEnv = (part: string) => /^\.env(?:\.|$)/u.test(part) && !envTemplateNames.has(part);
export const inputPathSchema = z
  .string()
  .min(1)
  .max(240)
  .refine((value) => {
    const parts = value.split('/');
    return (
      // The controller writes its own .manifest records at the root of the inputs.
      !parts[0]?.startsWith('.manifest') &&
      parts.every((part) => safeName(part) && !refusedParts.has(part) && !refusedEnv(part))
    );
  }, 'Only regular declared files with safe relative paths are accepted.');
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
