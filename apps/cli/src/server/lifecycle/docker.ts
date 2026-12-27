import { serverError } from '../failures.ts';
import type { CliError } from '../../errors.ts';
import type { runProcess } from '../process.ts';

const dockerUnavailable = (reason = ''): CliError =>
  serverError(
    'DOCKER_UNAVAILABLE',
    `Docker is not available. ${reason}`.trim(),
    'Install Docker, start it and check that this user may use it, then retry `malm server up`.',
  );

export const dockerMemoryBytes = async (run: typeof runProcess): Promise<number> => {
  let result: Awaited<ReturnType<typeof runProcess>>;
  try {
    result = await run(['docker', 'info', '--format', '{{.MemTotal}}']);
  } catch {
    throw dockerUnavailable();
  }
  if (result.code !== 0) {
    // Docker's own reason tells a stopped daemon from a socket this user may not open.
    throw dockerUnavailable(result.stderr.trim());
  }
  const bytes = Number(result.stdout.trim());
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw dockerUnavailable();
  }
  return bytes;
};
