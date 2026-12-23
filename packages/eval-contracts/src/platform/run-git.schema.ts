import { z } from 'zod';

/** The commit and branch a run was started for: user input that may end up in a PR comment. */
export const commitSchema = z
  .string()
  .regex(/^[0-9a-f]{7,64}$/iu, 'Use a commit of 7 to 64 hexadecimal characters.');
export const branchSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[^\s\p{C}]*$/u, 'Use a branch without spaces, control or invisible characters.');
export const runGitSchema = z
  .object({ commit: commitSchema.optional(), branch: branchSchema.optional() })
  .strict();
