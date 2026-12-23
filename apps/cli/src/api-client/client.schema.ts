import { z } from 'zod';

/** Any JSON object, read to drop the response fields a schema does not know. */
export const responseObjectSchema = z.record(z.string(), z.unknown());
export const responseListSchema = z.array(z.unknown());
