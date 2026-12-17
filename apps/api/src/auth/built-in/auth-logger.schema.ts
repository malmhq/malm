import { z } from 'zod';

export const errorSchema = z.instanceof(Error);
export const plainSchema = z.union([z.string(), z.number(), z.boolean()]);
