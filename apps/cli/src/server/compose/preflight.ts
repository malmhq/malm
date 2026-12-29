import { setTimeout as delay } from 'node:timers/promises';
import type { z } from 'zod';
import { CliError } from '../../errors.ts';
import { chosenAddresses, localOrigin } from '../address.ts';
import { minimumDockerMemoryBytes } from '../lifecycle/names.ts';
import { dockerMemoryBytes } from '../lifecycle/docker.ts';
import { isLoopbackPortInUse } from '../ports.ts';
import { runProcess } from '../process.ts';
import type { runProcess as runProcessType } from '../process.ts';
import { serverUpOptionsSchema, type ComposeServerState } from '../server.schema.ts';
import { readServerState } from '../state.ts';
import type { ComposeEnv } from './compose.schema.ts';
import type { ComposeInstall } from './images.ts';
import { resolveComposeInstall } from './images.ts';
import { probeApi } from './services.ts';
import { readServerImages } from '../server-images.ts';
import { composeProject } from './project.ts';
import { readComposeEnv } from './settings.ts';
import type { DockerSocket } from './socket.ts';
import { detectDockerSocket } from './socket.ts';

type Run = typeof runProcessType;

export type ComposeContext = {
  run: Run;
  sleep: (milliseconds: number) => Promise<unknown>;
  probe: (origin: string) => Promise<number>;
  progress: (message: string) => void;
  log: (message: string) => void;
  options: z.infer<typeof serverUpOptionsSchema>;
  existing: ComposeServerState | undefined;
  previousEnv: ComposeEnv | undefined;
  socket: DockerSocket;
  port: number;
  /** The loopback address; see `publicOrigin` for the one the server gives out. */
  origin: string;
  publicOrigin: string | undefined;
  publishAddress: string | undefined;
  install: ComposeInstall;
};

const parseOptions = (raw: z.input<typeof serverUpOptionsSchema>) =>
  serverUpOptionsSchema.parse(raw);

/** The compose record, or the empty record of a machine that has no server yet. */
const existingComposeRecord = async (): Promise<ComposeServerState | undefined> =>
  readServerState();

const assertDockerMemory = async (run: Run) => {
  const memory = await dockerMemoryBytes(run);
  if (memory < minimumDockerMemoryBytes) {
    throw new CliError({
      code: 'LOW_MEMORY',
      message: `Docker reports ${(memory / 1024 ** 3).toFixed(1)} GiB of memory; the local server needs at least 6 GiB.`,
      hint: 'In Docker Desktop, open Settings, Resources, and set Memory to 6 GiB or more (8 GiB recommended), then retry.',
      details: { available_bytes: memory, minimum_bytes: minimumDockerMemoryBytes },
    });
  }
};

const portMismatch = (existing: ComposeServerState, port: number) =>
  new CliError({
    code: 'PORT_MISMATCH',
    message: `The local server already publishes 127.0.0.1:${String(existing.port)}.`,
    hint: 'Run malm server down, then malm server up with the new port.',
    details: { current_port: existing.port, requested_port: port },
  });

const portTaken = (port: number) =>
  new CliError({
    code: 'PORT_IN_USE',
    message: `Port ${String(port)} on loopback is already in use.`,
    hint: 'Stop whatever listens on that port, or run malm server up --port <port> with a free one.',
    details: { port },
  });

/**
 * Whether Malm's own Compose project has a running container. It asks Docker by
 * project label, not through the compose files, so deleted files cannot hide a
 * live server and make its own port look taken by something else.
 */
const projectRunning = async (
  run: Run,
  existing: ComposeServerState | undefined,
): Promise<boolean> => {
  if (existing === undefined) {
    return false;
  }
  const listed = await run([
    'docker',
    'ps',
    '--quiet',
    '--filter',
    `label=com.docker.compose.project=${composeProject}`,
  ]);
  return listed.code === 0 && listed.stdout.trim() !== '';
};

/** A recorded port wins unless the user names a new one. */
const requestedPort = (
  existing: ComposeServerState | undefined,
  requested: z.infer<typeof serverUpOptionsSchema>,
): number => (existing && !requested.portExplicit ? existing.port : requested.port);

/**
 * A live server keeps the port it published; a stopped one only needs its port
 * free before the project starts.
 */
const assertPortUsable = async (options: {
  port: number;
  existing: ComposeServerState | undefined;
  running: boolean;
  portInUse: (port: number) => Promise<boolean>;
}) => {
  const { port, existing, running, portInUse: isInUse } = options;
  if (running) {
    if (existing !== undefined && port !== existing.port) {
      throw portMismatch(existing, port);
    }
    return;
  }
  if (await isInUse(port)) {
    throw portTaken(port);
  }
};

const resolvePort = async (options: {
  run: Run;
  existing: ComposeServerState | undefined;
  requested: z.infer<typeof serverUpOptionsSchema>;
  portInUse: (port: number) => Promise<boolean>;
}): Promise<number> => {
  const { run, existing, requested, portInUse } = options;
  const port = requestedPort(existing, requested);
  await assertPortUsable({
    port,
    existing,
    running: await projectRunning(run, existing),
    portInUse,
  });
  return port;
};

/** The host the active Docker context reaches, when the CLI can read it. */
const activeContextHost = async (run: Run): Promise<string | undefined> => {
  try {
    const inspected = await run([
      'docker',
      'context',
      'inspect',
      '--format',
      '{{.Endpoints.docker.Host}}',
    ]);
    const host = inspected.stdout.trim();
    return inspected.code === 0 && host !== '' ? host : undefined;
  } catch {
    return undefined;
  }
};

/** Every caller-provided seam with its production default in one place. */
const resolved = (dependencies: Parameters<typeof preflight>[1]) => ({
  run: dependencies.run ?? runProcess,
  log: dependencies.log ?? (() => undefined),
  progress: dependencies.progress ?? (() => undefined),
  sleep: dependencies.sleep ?? delay,
  probe: dependencies.probe ?? probeApi,
  portInUse: dependencies.portInUse ?? isLoopbackPortInUse,
});

/**
 * Validate the request and this machine before anything is pulled, written or
 * started: Docker answers, the runtime is Compose, the record matches, the port
 * is free and the compose values are readable.
 */
export const preflight = async (
  raw: z.input<typeof serverUpOptionsSchema>,
  dependencies: {
    run?: Run;
    sleep?: (milliseconds: number) => Promise<unknown>;
    probe?: (origin: string) => Promise<number>;
    portInUse?: (port: number) => Promise<boolean>;
    socket?: DockerSocket;
    packageRoot?: string | undefined;
    cwd?: string | undefined;
    progress?: (message: string) => void;
    log?: (message: string) => void;
    /** `reset` replaces the stored values, so a broken file must not stop it. */
    discardValues?: boolean;
  },
): Promise<ComposeContext> => {
  const seams = resolved(dependencies);
  const options = parseOptions(raw);
  // A release candidate is refused here, before Docker is asked anything.
  if (dependencies.packageRoot !== undefined) {
    await readServerImages(dependencies.packageRoot);
  }
  const existing = await existingComposeRecord();
  await assertDockerMemory(seams.run);
  const socket =
    dependencies.socket ??
    (await detectDockerSocket({ contextHost: await activeContextHost(seams.run) }));
  const previousEnv = dependencies.discardValues ? undefined : await readComposeEnv();
  const port = await resolvePort({
    run: seams.run,
    existing,
    requested: options,
    portInUse: seams.portInUse,
  });
  const addresses = chosenAddresses(options, existing, port);
  const install = await resolveComposeInstall({
    run: seams.run,
    packageRoot: dependencies.packageRoot,
    source: options.source,
    cwd: dependencies.cwd,
    log: seams.log,
  });
  return {
    ...seams,
    options,
    existing,
    previousEnv,
    socket,
    port,
    origin: localOrigin(port),
    ...addresses,
    install,
  };
};
