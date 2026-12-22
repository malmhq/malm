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

const dropValue = (): undefined => globalThis.undefined;
// Not bare numbers: the router would quote those in the URL.
const ranges = ['24h', '7d', '30d', 'all'] as const;

/** The executions list filters, as URL search params. No `range` means the past 7 days. */
export const executionsSearchSchema = z.object({
  status: z.exactOptional(z.enum(statuses)),
  agent: z.exactOptional(z.string()),
  scenario: z.exactOptional(z.string()),
  // A bad bookmark drops the value instead of failing the list.
  range: z.enum(ranges).optional().catch(dropValue),
});
