import { z } from 'zod';

/** Encoded or raw captured output an exec failure carries, when it carries it. */
const capturedOutput = z.union([
  z.string(),
  z.custom<Buffer>((value) => Buffer.isBuffer(value), 'Expected command output bytes.'),
]);

/** The captured streams an exec failure carries, when it carries them. */
export const execFailureStreamsSchema = z.object({
  stdout: capturedOutput.optional(),
  stderr: capturedOutput.optional(),
});
