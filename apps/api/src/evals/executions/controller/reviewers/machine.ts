import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { v4 as randomUUID } from 'uuid';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerChildEnvironment } from '../control.ts';
import { machineReviewBound } from './bound.ts';
import { prepareProviderReview, startProviderReview, stopProviderReviews } from './provider.ts';

/** How long a machine without a review stays open for the run's next one. */
const idleCloseMs = 10_000;
/** How long a closing helper gets to stop its reviews and delete its sandbox. */
const helperStopMs = 120_000;

type ReviewInput = Omit<Parameters<typeof prepareProviderReview>[0], 'sessionId'>;

/** One run's shared reviewer sandbox: the helper process that owns it, and its private files. */
type ReviewMachine = {
  id: string;
  /** Holds the record and provider key a later sweep needs to delete a sandbox left behind. */
  directory: string;
  reviews: number;
  /** Close without waiting; the sweep takes what a failed close leaves. */
  close: () => void;
  idle?: NodeJS.Timeout;
  started: Promise<{ socket: string; stop: () => Promise<void> }>;
  closed?: Promise<void>;
};

/** Every machine this controller process has open, by the run and reviewer it belongs to. */
const machines = new Map<string, ReviewMachine>();

const machinesDirectory = (config: ExecutionControllerConfig) =>
  join(config.CONTROLLER_STATE_DIRECTORY, 'review-machines');

/** Start the helper. It opens the sandbox on the first review. */
const startHelper = async (input: ReviewInput, machine: ReviewMachine) => {
  const { config } = input;
  await mkdir(machine.directory, { mode: 0o700, recursive: true });
  // The review that opens the machine may be cancelled while others wait for it.
  const { signal } = new AbortController();
  await startProviderReview({
    ...input,
    directory: machine.directory,
    sessionId: machine.id,
    signal,
    // That label differs between reviews, and the record must match the sandbox of any of them.
    failWhenFull: false,
  });
  // Not in the state directory: a bind mount may refuse sockets, and the path must stay short.
  const folder = await mkdtemp(join(tmpdir(), 'malm-review-'));
  const socket = join(folder, 'machine.sock');
  const helper = spawn(
    config.CONTROLLER_PYTHON,
    [
      join(
        config.CONTROLLER_RUNTIME_DIRECTORY,
        'dist/eval-runtime/execution/review/provider/execute.py',
      ),
      '--serve',
      socket,
    ],
    {
      env: { ...controllerChildEnvironment(config), PYTHONDONTWRITEBYTECODE: '1' },
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
  const exit = once(helper, 'exit').finally(machine.close);
  const ready = once(helper.stdout, 'data').then(() => true);
  const stop = async () => {
    const force = setTimeout(() => helper.kill('SIGKILL'), helperStopMs);
    helper.stdin.end();
    await exit.catch(() => undefined);
    clearTimeout(force);
    await rm(folder, { recursive: true, force: true });
  };
  helper.stdin.on('error', () => undefined);
  if (!(await Promise.race([ready, exit.then(() => false)]))) {
    await stop();
    throw new InvariantError('The review machine helper stopped before it was ready.');
  }
  return { socket, stop };
};

/** End the helper, then whatever sandbox and key file it left. A failure here is swept later. */
const closeMachine = (config: ExecutionControllerConfig, key: string, machine: ReviewMachine) => {
  clearTimeout(machine.idle);
  machine.closed ??= (async () => {
    try {
      const started = await machine.started.catch(() => undefined);
      await started?.stop();
      await stopProviderReviews(config, machine.directory);
      await rm(machine.directory, { recursive: true, force: true });
    } finally {
      machines.delete(key);
    }
  })();
  return machine.closed;
};

const openMachine = (key: string, input: ReviewInput) => {
  const id = randomUUID();
  const machine: ReviewMachine = {
    id,
    directory: join(machinesDirectory(input.config), id),
    reviews: 0,
    close: () => {
      closeMachine(input.config, key, machine).catch(() => undefined);
    },
    started: Promise.resolve().then(() => startHelper(input, machine)),
  };
  machines.set(key, machine);
  return machine;
};

/**
 * Give a review its place in the one sandbox its run's reviews with the same reviewer share, and
 * open that sandbox if none is. `cleanup` leaves it; the last review to leave lets it close.
 */
export const joinReviewMachine = async (input: ReviewInput) => {
  const { scope, provider, agent } = input;
  const key = canonicalJson(
    toJsonValue({ org: scope.org_id, execution: scope.execution_id, provider, agent }),
  ).hash;
  for (;;) {
    const closing = machines.get(key)?.closed;
    if (!closing) {
      break;
    }
    await closing.catch(() => undefined);
  }
  const machine = machines.get(key) ?? openMachine(key, input);
  clearTimeout(machine.idle);
  machine.reviews += 1;
  const leave = () => {
    machine.reviews -= 1;
    if (machine.reviews === 0) {
      machine.idle = setTimeout(machine.close, idleCloseMs).unref();
    }
  };
  try {
    const { socket } = await machine.started.catch((error: unknown) => {
      machine.close();
      throw error;
    });
    // Checked for each review, so a sandbox choice or key the organization took back stops it.
    const { sandbox, cleanup } = await prepareProviderReview({ ...input, sessionId: machine.id });
    return {
      sandbox: { ...sandbox, machine: { socket, reviews_at_once: machineReviewBound } },
      cleanup: async () => {
        leave();
        await cleanup();
      },
    };
  } catch (error) {
    leave();
    throw error;
  }
};

/** Close every open machine, for a controller that stops. */
export const closeReviewMachines = async (config: ExecutionControllerConfig) => {
  await Promise.allSettled(
    [...machines].map(([key, machine]) => closeMachine(config, key, machine)),
  );
};

/** Delete the sandbox and key file of every machine an earlier process or a failed close left. */
export const sweepReviewMachines = async (config: ExecutionControllerConfig) => {
  const left = await readdir(machinesDirectory(config)).catch(() => []);
  const open = new Set([...machines.values()].map(({ id }) => id));
  for (const id of left.filter((name) => !open.has(name))) {
    const directory = join(machinesDirectory(config), id);
    await stopProviderReviews(config, directory);
    await rm(directory, { recursive: true, force: true });
  }
};
