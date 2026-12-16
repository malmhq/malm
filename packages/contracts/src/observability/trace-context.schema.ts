import { z } from 'zod';

/** W3C `traceparent` header value; rejects all-zero trace and span IDs. */
export const traceparentSchema = z
  .string()
  .regex(/^00-([a-f0-9]{32})-([a-f0-9]{16})-([a-f0-9]{2})$/u)
  .refine((value) => !value.slice(3, 35).match(/^0+$/u) && !value.slice(36, 52).match(/^0+$/u));
