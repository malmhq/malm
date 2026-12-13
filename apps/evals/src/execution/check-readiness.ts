import { homedir } from 'node:os';
import { join } from 'node:path';
import { isWindows } from '@malm/os-compat';

/**
 * The installed Harbor runtime. The controller image pins its interpreter as
 * CONTROLLER_PYTHON and passes it to the child it starts, because the image's
 * own home is not where the runtime lives.
 */
export const harborPython = (): string =>
  process.env['CONTROLLER_PYTHON'] ??
  join(
    process.env['MALM_HOME'] ?? join(homedir(), '.malm'),
    'runtime',
    'harbor-0.22.0',
    '.venv',
    ...(isWindows ? ['Scripts', 'python.exe'] : ['bin', 'python']),
  );
