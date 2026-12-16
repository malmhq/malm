import { join } from 'node:path';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import type { BoundedChildInput } from './child-input.ts';
import { attachChildFraming, spawnProcessStream, waitForChildStream } from './child-stream.ts';
import { InvariantError } from '@malm/contracts';

/** How many local children this controller process is running per unit. */
const running = new Map<string, number>();

/** Refuse a proof while this process still runs a local child for the unit. */
export const assertLocalChildAbsent = (unit: string) => {
  if (localChildRunning(unit)) {
    throw new InvariantError(
      'A controller-local child is still running; retain its journal before proving it stopped.',
    );
  }
};

/** Whether this controller process still runs a local child for the unit. */
export const localChildRunning = (unit: string) => (running.get(unit) ?? 0) > 0;

/** Review and analysis entries read one invocation and print plain JSON; only the runtime is framed. */
export const localChildFraming = (entry: BoundedChildInput['entry']) => {
  const framed = entry === 'provider.js';
  return { pod: !framed, singleShot: !framed };
};

/** The local entry runs in this controller container, from its sealed runtime directory. */
export const localChildEnvironment = (
  config: ExecutionControllerConfig,
  entry: BoundedChildInput['entry'],
): Record<string, string> | undefined => {
  if (entry === 'controller-prepare.js') {
    // Preparation stages its install check in MALM_HOME, then bind-mounts that
    // directory into a container on the host daemon. The controller state
    // directory is mounted at the same absolute path on both sides, so the
    // daemon resolves what this container wrote.
    return { MALM_HOME: join(config.CONTROLLER_STATE_DIRECTORY, 'local-preparation') };
  }
  if (entry === 'provider.js') {
    // The provider runtime starts Harbor from the interpreter this image pins;
    // its own fallback (~/.malm) is not where the image installs it.
    return { CONTROLLER_PYTHON: config.CONTROLLER_PYTHON };
  }
  return undefined;
};

/** The local entry runs in this controller container, from its sealed runtime directory. */
export const localChild = async (
  config: ExecutionControllerConfig,
  input: BoundedChildInput,
  signal: AbortSignal,
) => {
  if (!input.local) {
    throw new InvariantError('A local child requires its local entry.');
  }
  const args = [
    join(config.CONTROLLER_RUNTIME_DIRECTORY, 'dist', input.entry),
    ...(input.entry === 'provider.js' ? ['--controller-stdio'] : ['--controller-local']),
  ];
  const environment = localChildEnvironment(config, input.entry);
  const stream = spawnProcessStream(
    config,
    {
      file: process.execPath,
      args,
      ...(environment ? { environment } : {}),
    },
    { ready: false, signal },
  );
  running.set(input.unit, (running.get(input.unit) ?? 0) + 1);
  try {
    attachChildFraming(stream, {
      ...localChildFraming(input.entry),
      local: true,
      greeting: undefined,
      invocation: input.invocation,
      dispatch: input.dispatch,
      observe: input.observe,
      signal,
    });
    const code = await waitForChildStream(stream);
    return { code, stdout: stream.stdout, stderr: stream.stderr };
  } catch (error) {
    stream.stop();
    throw error;
  } finally {
    signal.removeEventListener('abort', stream.stop);
    const remaining = (running.get(input.unit) ?? 1) - 1;
    if (remaining > 0) {
      running.set(input.unit, remaining);
    } else {
      running.delete(input.unit);
    }
  }
};
