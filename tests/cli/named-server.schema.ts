import { z } from 'zod';

/** What `execFile` returns, and what it throws for a non-zero exit. */
export const childOutputSchema = z.looseObject({ stdout: z.string() });
