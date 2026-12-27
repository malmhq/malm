import { z } from 'zod';

export const localSignInBodySchema = z.strictObject({ token: z.string().min(1).max(256) });
