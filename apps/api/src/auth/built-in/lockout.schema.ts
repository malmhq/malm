import { z } from 'zod';

/** The only sign-in field the lockout hook reads; other fields belong to Better Auth. */
export const signInEmailBodySchema = z.object({ email: z.string() });

/** The fields the sign-in code cap reads from the send-code request. */
export const signInCodeBodySchema = z.object({ email: z.string(), type: z.string() });
