import { z } from 'zod';

export const analysisIdRowSchema = z.object({ id: z.uuid() });
export const evaluationNameRowSchema = z.object({ name: z.string() });
