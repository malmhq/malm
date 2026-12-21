import { z } from 'zod';

const statuses = [
  'queued',
  'preparing',
  'running',
  'finalizing',
  'completed',
  'failed',
  'stopping',
  'cancelled',
  'unknown',
] as const;

/** The executions list filters, as URL search params. D7b adds the controls that set them. */
export const executionsSearchSchema = z.object({
  status: z.exactOptional(z.enum(statuses)),
  agent: z.exactOptional(z.string()),
  scenario: z.exactOptional(z.string()),
  created_after: z.exactOptional(z.string()),
  created_before: z.exactOptional(z.string()),
});
