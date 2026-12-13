import { parseJson } from '@malm/contracts';
import { controllerPreparationInvocationSchema } from '@malm/eval-contracts';
import { readBoundedStdin } from '../../runtime/bounded-stdin.ts';
import { prepareEvaluation } from '../../preparation/prepare.ts';

/**
 * The controller's own container has the Docker socket: prepare here from the
 * request it passes, and record the candidate. The controller's SIGTERM must end
 * this child while a Docker build continues, so no signal handler is installed.
 */
try {
  const input = await readBoundedStdin(1024 ** 2, 'Preparation invocation exceeds its allowance.');
  const { request } = controllerPreparationInvocationSchema.parse(parseJson(input));
  if (request.frozen_baseline) {
    throw new Error('A local preparation cannot reuse a frozen baseline.');
  }
  const candidate = await prepareEvaluation(request.input_directory, request.config, {
    environment: request.environment ?? {},
    protectedAddresses: request.protected_addresses ?? [],
    onProgress: (stage) => {
      process.stderr.write(
        `${JSON.stringify({ malm_preparation_progress: { stage, started_at: new Date().toISOString() } })}\n`,
      );
    },
  });
  process.stdout.write(JSON.stringify(candidate) + '\n');
} catch (error) {
  process.stderr.write(
    JSON.stringify({
      error: 'PREPARATION_FAILED',
      // Keep the actionable cause (a checksum mismatch, a missing source file); the CLI shows it.
      ...(error instanceof Error ? { message: error.message } : {}),
    }) + '\n',
  );
  process.exitCode = 1;
}
