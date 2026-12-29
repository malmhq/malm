import { parseJson } from '@malm/contracts';
import { EvaluationError } from '../errors.ts';
import { childFailures } from './errors.ts';
import { controllerPreparationInvocationSchema } from '@malm/eval-contracts';
import { readBoundedStdin } from '../../runtime/bounded-stdin.ts';
import { PreparationPodError } from '../../preparation/pod-mode.ts';
import { prepareEvaluation } from '../../preparation/prepare.ts';

/**
 * The controller's own container prepares here from the request it passes, and
 * records the candidate. On local Docker it uses the container's Docker socket; the
 * controller's SIGTERM must end this child while a Docker build continues, so no
 * signal handler is installed. On a provider no Docker call is made at all.
 */
try {
  const input = await readBoundedStdin(1024 ** 2, 'Preparation invocation exceeds its allowance.');
  const { request, provider } = controllerPreparationInvocationSchema.parse(parseJson(input));
  if (request.frozen_baseline) {
    throw new EvaluationError(childFailures.frozenBaselineUnsupported);
  }
  // A provider's helper deletes its sandbox on SIGTERM, so the controller's stop reaches it.
  const stop = new AbortController();
  if (provider) {
    process.once('SIGTERM', () => {
      stop.abort();
    });
  }
  const candidate = await prepareEvaluation(request.input_directory, request.config, {
    provider,
    signal: stop.signal,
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
      error: error instanceof PreparationPodError ? error.code : 'PREPARATION_FAILED',
      // Keep the actionable cause (a checksum mismatch, a missing source file); the CLI shows it.
      ...(error instanceof Error ? { message: error.message } : {}),
    }) + '\n',
  );
  process.exitCode = 1;
}
