import { stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseJson } from '@malm/contracts';
import { createHttpClient } from '@malm/http-client';
import type { runProcess } from '../process.ts';
import type { ComposeEnv, ComposeService, ComposeVolume } from './compose.schema.ts';
import { composeServiceSchema, composeVolumesSchema } from './compose.schema.ts';
import {
  composeArgv,
  composeDirectory,
  composeDirectoryIn,
  composeProject,
  composeSecretKeysFile,
} from './project.ts';
import { required, serverError } from '../failures.ts';
import { CliError } from '../../errors.ts';
import { serverStateChangedAt } from '../state.ts';
import { readComposeEnv } from './settings.ts';

type Run = typeof runProcess;

/** Docker itself missing is a Docker problem; a spawn failure must not become INTERNAL_ERROR. */
const dockerUnavailable = () =>
  serverError(
    'DOCKER_UNAVAILABLE',
    'Docker did not answer.',
    'Install Docker and start it, then retry the command.',
  );

/** One Compose call, with a Docker that is not installed reported as such. */
export const composeProcess = async (run: Run, argv: string[], input?: string) => {
  try {
    return await run(argv, input === undefined ? {} : { input });
  } catch {
    throw dockerUnavailable();
  }
};

const unreadable = () =>
  serverError(
    'COMPOSE_STATUS_FAILED',
    'Docker Compose returned service data this CLI cannot read.',
    'Check that docker compose runs on this machine, then run malm server status again.',
  );

/** Compose prints one JSON array, and older releases one object per line. */
const serviceObjects = (text: string): unknown[] => {
  const trimmed = text.trim();
  if (trimmed === '') {
    return [];
  }
  const parsed: unknown = trimmed.startsWith('[')
    ? parseJson(trimmed)
    : trimmed.split('\n').map((line) => parseJson(line));
  if (!Array.isArray(parsed)) {
    throw unreadable();
  }
  return parsed;
};

/** What Docker lists under this Compose project, one line each. */
const projectLines = async (run: Run, list: string[], format: string): Promise<string[]> => {
  const listed = await composeProcess(run, [
    'docker',
    ...list,
    '--filter',
    `label=com.docker.compose.project=${composeProject}`,
    '--format',
    format,
  ]);
  if (listed.code !== 0) {
    throw dockerUnavailable();
  }
  return listed.stdout.split('\n').filter(Boolean);
};

/** Also true for the same directory reached through a symlink or spelled in another letter case. */
const isThisComposeDirectory = async (path: string): Promise<boolean> => {
  if (path === composeDirectory()) {
    return true;
  }
  try {
    const [theirs, ours] = await Promise.all([stat(path), stat(composeDirectory())]);
    return theirs.dev === ours.dev && theirs.ino === ours.ino;
  } catch {
    return false;
  }
};

const projectInUse = (found: string, wayOut: string, details: Record<string, string> = {}) =>
  new CliError({
    code: 'PROJECT_IN_USE',
    message: `The Compose project ${composeProject} already has ${found}.`,
    hint: `${wayOut}, or set MALM_COMPOSE_PROJECT to another name.`,
    details: { project: composeProject, ...details },
  });

const directoryLabel = 'com.malm.server.directory';
/** The install's own id: two machines on one Docker can have a home at the same path. */
const idLabel = 'com.malm.server.id';

/** What this home can show for itself: its values, when it was set up and last recorded a server. */
type HomeProof = {
  env: ComposeEnv | undefined;
  setUpAt: number;
  recordedAt: number | undefined;
  hasContainers: boolean;
};

/** Docker gives a volume's time in whole seconds, from a clock that can be a little behind. */
const clockToleranceMs = 60_000;

/**
 * A volume without a mark is older than the marks. It is ours beside our containers, or when it was
 * made after this home was set up and before it last recorded a server, and the home has not been
 * moved or copied since.
 */
const isOurUnmarkedVolume = async (volume: ComposeVolume, proof: HomeProof): Promise<boolean> => {
  const { env, setUpAt, recordedAt, hasContainers } = proof;
  if (recordedAt === undefined || hasContainers) {
    return recordedAt !== undefined;
  }
  const createdAt = Date.parse(volume.CreatedAt ?? '');
  return (
    env !== undefined &&
    setUpAt - clockToleranceMs <= createdAt &&
    createdAt <= recordedAt &&
    (await isThisComposeDirectory(composeDirectoryIn(env.MALM_HOME)))
  );
};

const isOurVolume = async (volume: ComposeVolume, proof: HomeProof): Promise<boolean> => {
  const directory = volume.Labels[directoryLabel];
  if (directory === undefined) {
    return isOurUnmarkedVolume(volume, proof);
  }
  const sameInstall = proof.env
    ? volume.Labels[idLabel] === proof.env.MALM_CONTROLLER_ID
    : proof.recordedAt !== undefined;
  return sameInstall && (await isThisComposeDirectory(directory));
};

const projectVolumes = async (run: Run): Promise<ComposeVolume[]> => {
  const names = await projectLines(run, ['volume', 'ls'], '{{.Name}}');
  if (names.length === 0) {
    return [];
  }
  const inspected = await composeProcess(run, ['docker', 'volume', 'inspect', ...names]);
  if (inspected.code !== 0) {
    throw dockerUnavailable();
  }
  try {
    return composeVolumesSchema.parse(parseJson(inspected.stdout));
  } catch {
    throw unreadable();
  }
};

const assertVolumesOwned = async (run: Run, hasContainers: boolean): Promise<void> => {
  const volumes = await projectVolumes(run);
  if (volumes.length === 0) {
    return;
  }
  const proof = {
    // `down` is the way out of a values file that cannot be read, so that is not an error here.
    env: await readComposeEnv().catch(() => undefined),
    // The key file is written once, before the first volume.
    setUpAt: await stat(composeSecretKeysFile()).then(
      (file) => file.mtimeMs,
      () => Infinity,
    ),
    recordedAt: await serverStateChangedAt(),
    hasContainers,
  };
  for (const volume of volumes) {
    if (!(await isOurVolume(volume, proof))) {
      throw projectInUse(
        proof.recordedAt === undefined
          ? 'data volumes, and this MALM_HOME records no server'
          : 'data volumes that this MALM_HOME did not create',
        'Run the command with the MALM_HOME that set that server up',
      );
    }
  }
};

/**
 * Refuse a project another `MALM_HOME` set up: `up` would give it new passwords and paths, and
 * `down` would delete its data. Containers name the directory that made them, and volumes carry the
 * mark `claimProject` gave them. A record in this home alone proves nothing: it can outlive its
 * server.
 */
export const assertProjectOwned = async (run: Run): Promise<void> => {
  const owners = await projectLines(
    run,
    ['ps', '--all'],
    '{{.Label "com.docker.compose.project.working_dir"}}',
  );
  for (const owner of new Set(owners)) {
    if (!(await isThisComposeDirectory(owner))) {
      const home = dirname(dirname(owner));
      throw projectInUse(
        'containers that this MALM_HOME did not create',
        `Run the command with MALM_HOME=${home}`,
        { compose_directory: owner },
      );
    }
  }
  await assertVolumesOwned(run, owners.length > 0);
};

export const notStarted = {
  code: 'COMPOSE_UP_FAILED',
  message: 'The local server did not start.',
  hint: 'Run malm server logs api, or docker logs malm-server-migrate-1 if the migration failed, fix what it reports, then run malm server up again.',
} as const;

/**
 * Take the project for this home, just before anything starts. Docker keeps the labels of the first
 * `volume create` of a name, so of two installs at once one wins and the other is refused.
 * The mark is not in compose.yaml: Compose offers to recreate, and so empty, a volume whose
 * definition changed.
 */
export const claimProject = async (run: Run, id: string): Promise<void> => {
  const listed = required(
    await composeProcess(run, await composeArgv('config', '--volumes')),
    notStarted,
  );
  await assertProjectOwned(run);
  for (const volume of listed.stdout.split('\n').filter(Boolean).sort()) {
    const labels = [
      `com.docker.compose.project=${composeProject}`,
      `com.docker.compose.volume=${volume}`,
      `${directoryLabel}=${composeDirectory()}`,
      `${idLabel}=${id}`,
    ].flatMap((label) => ['--label', label]);
    required(
      await composeProcess(run, [
        'docker',
        'volume',
        'create',
        ...labels,
        `${composeProject}_${volume}`,
      ]),
      notStarted,
    );
    await assertProjectOwned(run);
  }
};

/** The services of the `malm-server` compose project; empty when it is not created. */
export const listComposeServices = async (run: Run): Promise<ComposeService[]> => {
  const listed = await composeProcess(run, await composeArgv('ps', '--all', '--format', 'json'));
  if (listed.code !== 0) {
    return [];
  }
  try {
    return serviceObjects(listed.stdout).map((item) => composeServiceSchema.parse(item));
  } catch {
    throw unreadable();
  }
};

/** The API endpoint `malm server status` and `up` probe; it needs no credentials. */
export const probeApi = async (origin: string): Promise<number> => {
  const response = await createHttpClient(origin)('/v1/public/oauth-client', { timeoutMs: 5000 });
  response.body.destroy();
  return response.status;
};

/**
 * Run one command inside a started service. The command is an argument array,
 * so the stdin payload (a password, a token) never reaches an argv.
 */
export const composeExec = async (
  run: Run,
  options: { service: string; command: string[]; input?: string },
) =>
  composeProcess(
    run,
    await composeArgv('exec', '--no-TTY', options.service, ...options.command),
    options.input,
  );

export const waitForApi = async (options: {
  probe: (origin: string) => Promise<number>;
  origin: string;
  sleep: (milliseconds: number) => Promise<unknown>;
}): Promise<void> => {
  const attempts = 60;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await options.probe(options.origin);
      return;
    } catch {
      if (attempt < attempts) {
        await options.sleep(2000);
      }
    }
  }
  throw serverError(
    'COMPOSE_API_UNREACHABLE',
    `The local server's API did not answer at ${options.origin} after about two minutes.`,
    'Run malm server logs api to read what the API reported, then run malm server up again.',
  );
};
