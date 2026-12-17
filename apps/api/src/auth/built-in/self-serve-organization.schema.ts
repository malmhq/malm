import { z } from 'zod';

export const createOwnOrganizationBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
});

/** The driver error behind a Postgres unique violation, with the constraint it names. */
export const uniqueViolationSchema = z.object({ code: z.literal('23505'), constraint: z.string() });
