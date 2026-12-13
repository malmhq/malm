import { z } from 'zod';
import { planAuthSchema } from '@malm/eval-contracts';

/** Local metadata only; the login file sits beside it, never its value. */
export const planSecretRecordSchema = z.strictObject({
  schema_version: z.literal(1),
  execution_id: z.uuid(),
  evaluation_id: z.uuid(),
  org_id: z.uuid(),
  /** The plan login this machine wrote for the execution; absent for an older record. */
  plan: planAuthSchema.optional(),
});
export type PlanSecretRecord = z.infer<typeof planSecretRecordSchema>;

/** A read failure that carries the API's HTTP status, when it has one. */
export const planSecretReadFailureSchema = z
  .object({ details: z.object({ status: z.number().int() }).loose() })
  .loose();
