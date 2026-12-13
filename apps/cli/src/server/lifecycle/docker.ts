import { serverError } from '../failures.ts';
import type { CliError } from '../../errors.ts';
import type { runProcess } from '../process.ts';

const dockerUnavailable = (): CliError =>
  serverError(
    'DOCKER_UNAVAILABLE',
    'Docker is not available.',
    'Install Docker and start it, then retry `malm server up`.',
  );

export const dockerMemoryBytes = async (run: typeof runProcess): Promise<number> => {
  let result: Awaited<ReturnType<typeof runProcess>>;
  try {
    result = await run(['docker', 'info', '--format', '{{.MemTotal}}']);
  } catch {
    throw dockerUnavailable();
  }
  if (result.code !== 0) {
    throw dockerUnavailable();
  }
  const bytes = Number(result.stdout.trim());
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw dockerUnavailable();
  }
  return bytes;
};
