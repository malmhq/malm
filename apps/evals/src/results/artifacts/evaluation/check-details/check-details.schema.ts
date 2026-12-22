import { z } from 'zod';

export const assertionSchema = z.object({
  verdict: z.enum(['pass', 'fail', 'ungradable']),
  explanation: z.string().min(1),
  /** Absent where no short form exists, as for an unattributable call. */
  description: z.string().min(1).optional(),
});
export const attemptSchema = z.object({
  verdict: z.string(),
  assertions: z.array(assertionSchema),
  trace_call_id: z.string().nullable(),
  observation: z.object({
    command: z.array(z.string().nullable()).optional(),
    tool: z.string().optional(),
    arguments: z.json().optional(),
    output: z.json().optional(),
  }),
});
/** The parts of a finding's observation a reader is shown; other shapes have no details. */
export const observedSchema = z.object({
  attempts: z.array(attemptSchema).optional(),
  assertions: z.array(assertionSchema).optional(),
});
