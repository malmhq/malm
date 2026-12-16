import { writeSync } from 'node:fs';

export const reportFailure = (operation: 'export' | 'flush' | 'shutdown') => {
  try {
    writeSync(process.stderr.fd, JSON.stringify({ event: 'telemetry_failed', operation }) + '\n');
  } catch {
    // Diagnostics must remain optional when stderr is closed or full.
  }
};
