/**
 * Helpers for the server lifecycle flows: servers that are not started yet, the
 * Docker facts a test arranges around (a stopped container, a recreated one) and
 * the files `server up` leaves in the home.
 */
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { promisify } from 'node:util';

import { dataOf, malm } from './cli.ts';
import { waitFor } from './runs.ts';
import { scratchDirectory } from './scratch.ts';
import { serverStateSchema } from './shapes.schema.ts';
import { uniqueProject } from './stack.ts';
import type { Account } from './cli.ts';

const docker = promisify(execFile);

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

/** The permission bits of a file, for "owner-only" checks. */
export const fileMode = async (path: string) => ((await stat(path)).mode & 0o777).toString(8);
