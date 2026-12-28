import { z } from 'zod';

/** Harbor's ExceptionInfo, as the Python task handoff records it. */
export const harborExceptionSchema = z.looseObject({
  exception_type: z.string().min(1).max(512),
  exception_message: z.string().optional(),
});

/** The events an agent reports its own failure in; tool results and model text are other types. */
export const agentErrorEventSchema = z.union([
  z.object({ type: z.literal('result'), is_error: z.literal(true) }),
  z.object({ type: z.enum(['turn.failed', 'error']) }),
]);
