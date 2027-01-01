import { join } from 'node:path';
import { parseJson, serverLabel } from '@malm/contracts';
import { removeServerApiKey } from '../api-key-file.ts';
import { CliError } from '../../errors.ts';
import { redactToolOutput } from '../failures.ts';
import { runProcess } from '../process.ts';
import type { runProcess as runProcessType } from '../process.ts';
import type { ComposeServerState } from '../server.schema.ts';
import {
  pathIsFile,
  readServerState,
  removeServerFiles,
  serverDirectory,
  withServerMutationLock,
} from '../state.ts';
import { composeArgv, composeDirectory, composeFile, composeProject } from './project.ts';
import { executionContainersSchema } from './down.schema.ts';
import type { ExecutionContainer } from './down.schema.ts';
import { assertProjectOwned, composeProcess } from './services.ts';
import { readComposeEnv } from './settings.ts';

type Run = typeof runProcessType;

/** What `malm server down` removed, whichever runtime recorded the server. */
export type ComposeDownResult = {
  runtime: 'compose';
  removed: boolean;
  directory: string;
  profile_removed: boolean;
  images?: { removed: number; bytes: number };
  warnings: string[];
};

const imageReferences = (record: ComposeServerState | undefined): string[] =>
  record?.images === undefined
    ? []
    : [record.images.api, record.images.controller, record.images.compute];

/** Docker's byte size per reference, or an empty map when one of them is gone. */
const imageSizes = async (run: Run, references: string[]): Promise<Map<string, number>> => {
  const sizes = new Map<string, number>();
  for (const reference of references) {
    const inspected = await run(['docker', 'image', 'inspect', '--format', '{{.Size}}', reference]);
    const size = Number(inspected.stdout.trim());
    if (inspected.code === 0 && Number.isSafeInteger(size)) {
      sizes.set(reference, size);
    }
  }
  return sizes;
};

/**
 * Delete the Malm images this install pulled or built. Only what is gone counts
 * as freed; an image Docker still needs stays and is named in a warning.
 */
const removeImages = async (
  run: Run,
  record: ComposeServerState | undefined,
  warnings: string[],
): Promise<{ removed: number; bytes: number }> => {
  const references = imageReferences(record);
  const sizes = await imageSizes(run, references);
  let removed = 0;
  let bytes = 0;
  for (const reference of references) {
    const result = await run(['docker', 'image', 'rm', reference]);
    if (result.code === 0) {
      removed += 1;
      bytes += sizes.get(reference) ?? 0;
      continue;
    }
    const detail = redactToolOutput(result.stderr);
    warnings.push(
      `The image ${reference} stays${detail ? `: ${detail}` : ''}. Remove it with docker image rm once nothing uses it.`,
    );
  }
  return { removed, bytes };
};

const stopProject = async (run: Run, warnings: string[], recorded: boolean): Promise<boolean> => {
  if (!(await pathIsFile(composeFile()))) {
    // Without the project file Compose cannot be asked to stop anything, so say
    // that instead of reporting a server this command never reached.
    if (recorded) {
      warnings.push(
        `The compose file ${composeFile()} is gone, so Docker Compose could not be asked to stop the project. If its containers still run, remove them with docker compose --project-name malm-server down --volumes.`,
      );
    }
    return false;
  }
  const down = ['down', '--volumes', '--remove-orphans'];
  // Without its values the project file does not parse, so Compose goes by the project's labels.
  const hasValues = (await readComposeEnv().catch(() => undefined)) !== undefined;
  const stopped = await composeProcess(
    run,
    hasValues
      ? await composeArgv(...down)
      : ['docker', 'compose', '--project-name', composeProject, ...down],
  );
  if (stopped.code !== 0) {
    const stderr = redactToolOutput(stopped.stderr);
    throw new CliError({
      code: 'COMPOSE_DOWN_FAILED',
      message: 'Docker Compose could not stop and remove the local server.',
      hint: stderr
        ? 'Fix what Docker reported, then run malm server down again. The server is still running.'
        : 'Check that Docker is running, then run malm server down again.',
      details: stderr ? { stderr } : {},
    });
  }
  return true;
};

const evaluationLabel = 'label=com.malm.evaluation-run';

/**
 * Whether a run container is this server's. An older version set no server label, so such a
 * container is ours only when the files it runs from are under this server's controller state.
 */
const ownedHere = (container: ExecutionContainer): boolean => {
  const owner = container.Config.Labels[serverLabel];
  if (owner !== undefined) {
    return owner === composeProject;
  }
  const state = `${join(serverDirectory(), 'controller')}/`;
  return [
    container.Config.Labels['com.docker.compose.project.working_dir'],
    ...container.Mounts.map((mount) => mount.Source),
  ].some((path) => path?.replace(/^\/host_mnt/u, '').startsWith(state));
};

const listLines = async (run: Run, argv: string[]): Promise<string[]> => {
  const listed = await run(argv);
  return listed.code === 0 ? listed.stdout.split('\n').filter(Boolean) : [];
};

const executionContainers = async (run: Run): Promise<ExecutionContainer[]> => {
  const ids = await listLines(run, [
    'docker',
    'ps',
    '--all',
    '--quiet',
    '--filter',
    evaluationLabel,
  ]);
  if (ids.length === 0) {
    return [];
  }
  // A container that ends between the two calls fails the exit code; the rest are still printed.
  const inspected = await run(['docker', 'inspect', ...ids]);
  return executionContainersSchema.parse(parseJson(inspected.stdout || '[]'));
};

/**
 * Remove this server's run containers and networks. A killed run leaves them behind, and
 * Compose does not know them. Other servers on the same daemon keep theirs.
 */
const removeExecutionLeftovers = async (run: Run, warnings: string[]): Promise<void> => {
  const containers = await executionContainers(run);
  const owned = containers.filter(ownedHere);
  // An older review proxy mounts nothing; it is known by the review network it shares.
  const reviewNetworks = new Set(
    owned
      .flatMap((container) => Object.keys(container.NetworkSettings.Networks))
      .filter((name) => name.startsWith('malm-review-')),
  );
  const ids = containers
    .filter(
      (container) =>
        owned.includes(container) ||
        Object.keys(container.NetworkSettings.Networks).some((name) => reviewNetworks.has(name)),
    )
    .map((container) => container.Id);
  const labelled = await listLines(run, [
    'docker',
    'network',
    'ls',
    '--format',
    '{{.Name}}',
    '--filter',
    `label=${serverLabel}=${composeProject}`,
  ]);
  for (const [remove, targets, kind] of [
    [['rm', '--force'], ids, 'containers'],
    [['network', 'rm'], [...new Set([...labelled, ...reviewNetworks])], 'networks'],
  ] as const) {
    if (targets.length === 0) {
      continue;
    }
    const removed = await run(['docker', ...remove, ...targets]);
    if (removed.code !== 0) {
      warnings.push(
        `Some leftover run ${kind} could not be removed${redactToolOutput(removed.stderr) ? `: ${redactToolOutput(removed.stderr)}` : ''}. Remove them with docker ${remove.join(' ')} ${targets.join(' ')}.`,
      );
    }
  }
};

/** The controller's state can be root-owned when Docker runs natively; name it instead of failing. */
const removeServerFilesQuietly = async (warnings: string[]): Promise<void> => {
  try {
    await removeServerFiles();
  } catch (error) {
    const detail = error instanceof Error ? redactToolOutput(error.message) : '';
    warnings.push(
      `Some files under ${serverDirectory()} could not be deleted${detail ? `: ${detail}` : ''}. Remove them with sudo rm -rf ${serverDirectory()}.`,
    );
  }
};

/** Remove the Compose install and everything under the CLI's server directory. */
const removeComposeServer = async (
  options: { removeImages?: boolean },
  run: Run,
): Promise<ComposeDownResult> => {
  await assertProjectOwned(run);
  const state = await readServerState();
  const record = state?.runtime === 'compose' ? state : undefined;
  const warnings: string[] = [];
  const stopped = await stopProject(run, warnings, record !== undefined);
  // Only the Compose call stops a server; a record without a project file is a
  // failed install whose files still go.
  const removed = stopped;
  if (stopped) {
    await removeExecutionLeftovers(run, warnings);
  }
  const profileRemoved = await removeServerApiKey();
  const images = options.removeImages ? await removeImages(run, record, warnings) : undefined;
  await removeServerFilesQuietly(warnings);
  return {
    runtime: 'compose',
    removed,
    directory: composeDirectory(),
    profile_removed: profileRemoved,
    warnings,
    ...(images === undefined ? {} : { images }),
  };
};

/**
 * Remove the Compose local server this machine recorded. The caller holds the
 * local server mutation lock, so `reset` can reuse it.
 */
export const removeLocalServer = (
  options: { removeImages?: boolean },
  run: Run,
): Promise<ComposeDownResult> => removeComposeServer(options, run);

export const serverDown = async (
  options: { removeImages?: boolean } = {},
  dependencies: { run?: Run } = {},
): Promise<ComposeDownResult> =>
  withServerMutationLock(() => removeLocalServer(options, dependencies.run ?? runProcess));
