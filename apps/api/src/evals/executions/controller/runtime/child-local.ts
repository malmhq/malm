import { join } from 'node:path';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import type { BoundedChildInput } from './child-input.ts';
import { attachChildFraming, spawnProcessStream, waitForChildStream } from './child-stream.ts';

/** The local entry runs in this controller container, from its sealed runtime directory. */
export const localChild = async (
  config: ExecutionControllerConfig,
  input: BoundedChildInput,
  signal: AbortSignal,
) => {
  if (!input.local) {
    throw new Error('A local child requires its local entry.');
  }
  const args = [
    join(config.CONTROLLER_RUNTIME_DIRECTORY, 'dist', input.entry),
    ...(input.entry === 'provider.js' ? ['--controller-stdio'] : ['--controller-local']),
  ];
  const stream = spawnProcessStream(
    config,
    { file: process.execPath, args },
    { ready: false, signal },
  );
  attachChildFraming(stream, {
    pod: false,
    local: true,
    singleShot: input.entry === 'trial-capture.js',
    greeting: undefined,
    invocation: input.invocation,
    dispatch: input.dispatch,
    observe: input.observe,
    signal,
  });
  const code = await waitForChildStream(stream);
  return { code, stdout: stream.stdout, stderr: stream.stderr };
};
