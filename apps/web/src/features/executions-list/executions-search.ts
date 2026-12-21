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

// The API's date rule; a bad bookmark drops the value instead of failing the list.
const isoDate = z.iso.datetime({ precision: 3 });

/** The executions list filters, as URL search params. D7b adds the controls that set them. */
export const executionsSearchSchema = z
  .object({
    status: z.exactOptional(z.enum(statuses)),
    agent: z.exactOptional(z.string()),
    scenario: z.exactOptional(z.string()),
    created_after: isoDate.optional().catch(undefined),
    created_before: isoDate.optional().catch(undefined),
  })
  .transform(({ created_after, created_before, ...rest }) => ({
    ...rest,
    ...(created_after === undefined ? {} : { created_after }),
    ...(created_before === undefined ? {} : { created_before }),
  }));
