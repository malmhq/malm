/**
 * Helpers for the server lifecycle flows: servers that are not started yet, the
 * Docker facts a test arranges around (a stopped container, a recreated one) and
 * the files `server up` leaves in the home.
 */
import { execFile } from 'node:child_process';
import { appendFile, cp, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { dataOf, malm, repoRoot } from './cli.ts';
import { waitFor } from './runs.ts';
import { scratchDirectory } from './scratch.ts';
import { serverStateSchema } from './shapes.schema.ts';
import { freePort, uniqueProject } from './stack.ts';
import type { Account } from './cli.ts';

const docker = promisify(execFile);
const git = promisify(execFile);

/** A temporary home and a Compose project of its own, with no server installed. */
export const emptyServer = async (): Promise<Account> => ({
  home: await scratchDirectory('malm-black-box-lifecycle-'),
  project: uniqueProject(),
  origin: '',
  apiKey: null,
});

export const serverState = async (account: Account) =>
  dataOf(serverStateSchema, await malm(account, ['server', 'status']));

/** Poll `server status` until the recorded install reaches a phase. */
export const waitForPhase = (account: Account, phase: string) =>
  waitFor(
    `the server record to reach ${phase}`,
    async () => {
      const { state } = await serverState(account);
      return state.exists && state.phase === phase ? true : undefined;
    },
    300_000,
  );

const dockerOutput = async (args: readonly string[]) => (await docker('docker', args)).stdout;

const serviceFilter = (project: string, service?: string) => [
  '--filter',
  `label=com.docker.compose.project=${project}`,
  ...(service === undefined ? [] : ['--filter', `label=com.docker.compose.service=${service}`]),
];

/** The container ID of one running service of a Compose project. */
export const serviceContainer = async (project: string, service: string): Promise<string> => {
  const id = (await dockerOutput(['ps', '--quiet', ...serviceFilter(project, service)])).trim();
  if (id === '') {
    throw new Error(`No running ${service} container in ${project}.`);
  }
  return id;
};

/** The containers and volumes of a Compose project; a recreated one reads differently. */
const projectResources = async (project: string) => {
  const containers = await dockerOutput([
    'ps',
    '--all',
    ...serviceFilter(project),
    '--format',
    '{{.Label "com.docker.compose.service"}} {{.ID}}',
  ]);
  const names = (await dockerOutput(['volume', 'ls', '--quiet', ...serviceFilter(project)])).trim();
  const volumes = names
    ? await dockerOutput([
        'volume',
        'inspect',
        '--format',
        '{{.Name}} {{.CreatedAt}}',
        ...names.split('\n'),
      ])
    : '';
  return `${containers}${volumes}`.split('\n').filter(Boolean);
};

/** What `docker compose down` without `--volumes` leaves: the data and no containers. */
const removeContainers = async (project: string) => {
  const listed = await dockerOutput(['ps', '--all', '--quiet', ...serviceFilter(project)]);
  const ids = listed.split('\n').filter(Boolean);
  if (ids.length > 0) {
    await dockerOutput(['rm', '--force', ...ids]);
  }
};

/**
 * The same Compose project with another `MALM_HOME` and a free port, as a new user profile or a
 * temporary HOME would run it: `server up`, then `down`, then `reset`, first beside the running
 * server and then beside the volumes it leaves. Returns the error codes and every container or
 * volume those commands removed or made. The project ends with volumes only.
 */
export const secondHomeTries = async (account: Account, env: NodeJS.ProcessEnv) => {
  const second = {
    ...account,
    home: await scratchDirectory('malm-black-box-second-home-'),
    apiKey: null,
  };
  const run = async (...args: string[]) =>
    malm(second, ['server', ...args], { cwd: repoRoot, env, timeoutMs: 1_500_000 });
  const codes = new Set<string | undefined>();
  const changed: string[] = [];
  const tryAll = async () => {
    const before = await projectResources(account.project);
    const up = await run('up', '--port', String(await freePort()));
    const down = await run('down');
    const reset = await run('reset', '--yes');
    for (const result of [up, down, reset]) {
      codes.add(result.envelope.error?.code);
    }
    const after = await projectResources(account.project);
    changed.push(
      ...before.filter((line) => !after.includes(line)),
      ...after.filter((line) => !before.includes(line)),
    );
  };
  await tryAll();
  await removeContainers(account.project);
  await tryAll();
  return { codes, changed };
};

/** A project deleted by hand, as `docker compose down --volumes` would: no home hears of it. */
export const removeProject = async (project: string) => {
  await removeContainers(project);
  const listed = await dockerOutput(['volume', 'ls', '--quiet', ...serviceFilter(project)]);
  const names = listed.split('\n').filter(Boolean);
  if (names.length > 0) {
    await dockerOutput(['volume', 'rm', ...names]);
  }
};

/**
 * Two homes install on one free Compose project at the same time. Then the winner's server is
 * removed by hand, so its record outlives it, and the other home installs there. Returns what each
 * home was told and what its commands changed of the other's server.
 */
export const twoHomesInstall = async (account: Account) => {
  const { project } = account;
  const homes = [
    { ...account, apiKey: null },
    { ...account, apiKey: null, home: await scratchDirectory('malm-black-box-second-home-') },
  ];
  const server = async (home: Account, ...args: string[]) => {
    const ran = await malm(home, ['server', ...args], { cwd: repoRoot, timeoutMs: 1_500_000 });
    return ran.envelope.error?.code ?? 'ok';
  };
  const up = async (home: Account) => server(home, 'up', '--port', String(await freePort()));

  const atOnce = await Promise.all(homes.map(up));
  const [winner, loser] = atOnce[0] === 'ok' ? homes : homes.toReversed();
  if (winner === undefined || loser === undefined) {
    throw new Error('Two homes were expected.');
  }
  const winnerServer = await projectResources(project);
  const loserDown = await server(loser, 'down');
  const winnerKept = (await projectResources(project)).join() === winnerServer.join();

  await removeProject(project);
  const loserUp = await up(loser);
  await removeContainers(project);
  const loserVolumes = await projectResources(project);
  const staleDown = await server(winner, 'down');
  const loserKept = (await projectResources(project)).join() === loserVolumes.join();
  return {
    atOnce: atOnce.toSorted(),
    loserDown,
    winnerKept,
    loserUp,
    staleDown,
    loserKept,
    ownDown: await server(loser, 'down'),
  };
};

/** The permission bits of a file, for "owner-only" checks. */
export const fileMode = async (path: string) => ((await stat(path)).mode & 0o777).toString(8);

/** The tracked files of this checkout, uncommitted edits included, without its Git folder. */
export const checkoutCopy = async (): Promise<string> => {
  const directory = await scratchDirectory('malm-black-box-copy-');
  const { stdout } = await git('git', ['-C', repoRoot, 'ls-files', '-z'], {
    maxBuffer: 16 * 1024 * 1024,
  });
  for (const path of stdout.split('\0').filter((name) => name !== '')) {
    await cp(join(repoRoot, path), join(directory, path));
  }
  return directory;
};

/**
 * A copy of this checkout with one changed file that the sealed controller
 * release holds: what a user has after pulling a newer Malm.
 */
export const newerCheckout = async (): Promise<string> => {
  const directory = await checkoutCopy();
  await appendFile(
    join(directory, 'apps/evals/src/results/html/report.css'),
    '\n/* A newer release. */\n',
  );
  // The build packs the files git lists.
  await git('git', ['-C', directory, 'init', '--quiet']);
  await git('git', ['-C', directory, 'add', '--all', '--force']);
  return directory;
};
