import { z } from 'zod';

/** The row `malm.public_run_copy` returns for a public, copied run. */
export const publicRunCopyRowSchema = z.object({ copy_prefix: z.string() });
