import { z } from 'zod';

/** The holder recorded in a lock file; the pid lets a later process clear a stale one. */
export const pidLockSchema = z
  .object({
    pid: z.number().int().positive(),
    created_at: z.string(),
    token: z.string(),
  })
  .strict();
