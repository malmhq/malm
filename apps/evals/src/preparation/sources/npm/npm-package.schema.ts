import { z } from 'zod';

export const packResultSchema = z.tuple([
  z.object({ filename: z.string().regex(/^[A-Za-z0-9_.-]+\.tgz$/u) }),
]);

/** What `npm --json` prints on stdout when it fails. */
export const npmFailureSchema = z.object({
  error: z.object({ summary: z.string().min(1).max(300) }),
});
