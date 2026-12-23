import { z } from 'zod';

export const linkAnnotationSchema = z.object({ url: z.string() });
