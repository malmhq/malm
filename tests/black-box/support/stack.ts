/**
 * One Malm server for a whole flow file: the fake model, a temporary home, a
 * non-default port and `malm server up`/`down`. Nothing here touches `~/.malm`
 * or a server this file did not start.
 */
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { malm, readApiKey, repoRoot } from './cli.ts';
import type { Account, CliRun } from './cli.ts';

const exec = promisify(execFile);

/** A model key the fake never checks; it only has to exist as the stored secret. */
const placeholderModelKey = 'sk-ant-placeholder-keyless-black-box-0000';

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close(() => {
        resolve(port);
      });
    });
  });

/**
 * Where a trial container reaches the fake on this host. Docker Desktop and
 * OrbStack resolve `host.docker.internal`; Linux has no such name, so the
 * default bridge's gateway address is the host from inside a container.
 */
const hostForContainers = async () => {
  if (process.platform !== 'linux') {
    return 'host.docker.internal';
  }
  const { stdout } = await exec('docker', [
    'network',
    'inspect',
    'bridge',
    '--format',
    '{{(index .IPAM.Config 0).Gateway}}',
  ]);
  return stdout.trim();
};

const startFakeModel = async (port: number): Promise<ChildProcess> => {
  const fake = spawn(
    process.execPath,
    [
      '--experimental-strip-types',
      join(repoRoot, 'tests/acceptance/sandbox-suite/fake-model.ts'),
      String(port),
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  await new Promise<void>((resolve, reject) => {
    fake.once('error', reject);
    fake.once('exit', () => {
      reject(new Error('The fake model exited before it listened.'));
    });
    fake.stdout.once('data', () => {
      resolve();
    });
  });
  return fake;
};

/** With MALM_BLACK_BOX_LOGS set (CI), keep every container's log before `server down` removes them. */
const saveContainerLogs = async () => {
  const directory = process.env['MALM_BLACK_BOX_LOGS'];
  if (directory === undefined) {
    return;
  }
  await mkdir(directory, { recursive: true });
  const { stdout } = await exec('docker', ['ps', '--all', '--format', '{{.Names}}']);
  for (const name of stdout.split('\n').filter((line) => line.trim() !== '')) {
    const log = await exec('docker', ['logs', name]).catch((error: unknown) => ({
      stdout: String(error),
      stderr: '',
    }));
    await writeFile(join(directory, `${name}.log`), `${log.stdout}\n${log.stderr}`);
  }
};

export type Stack = {
  readonly account: Account;
  readonly port: number;
  readonly up: CliRun;
  /** Stop the server, the fake and the temporary home; safe to call after `server down`. */
  readonly dispose: () => Promise<void>;
};

/** Start the fake model and `malm server up` on a free port with a temporary home. */
export const startStack = async (): Promise<Stack> => {
  const home = await mkdtemp(join(tmpdir(), 'malm-black-box-'));
  const [port, fakePort, host] = await Promise.all([freePort(), freePort(), hostForContainers()]);
  const fake = await startFakeModel(fakePort);
  const unauthenticated: Account = {
    home,
    origin: `http://127.0.0.1:${String(port)}`,
    apiKey: null,
  };
  const up = await malm(unauthenticated, ['server', 'up', '--port', String(port)], {
    // `server up` builds from the checkout it runs in.
    cwd: repoRoot,
    env: { MALM_LOCAL_MODEL_URL: `http://${host}:${String(fakePort)}` },
    timeoutMs: 1_500_000,
  });
  const dispose = async () => {
    fake.kill();
    await saveContainerLogs();
    try {
      // A test may already have run `server down`; a second one has nothing to remove.
      await malm(unauthenticated, ['server', 'down'], { timeoutMs: 300_000 }).catch(
        () => undefined,
      );
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  };
  if (!up.envelope.ok) {
    await dispose();
    throw new Error(`malm server up failed: ${up.stdout}`);
  }
  return {
    account: { ...unauthenticated, apiKey: await readApiKey(home) },
    port,
    up,
    dispose,
  };
};

/** Store the placeholder model secret every keyless eval needs. */
export const addPlaceholderModelSecret = (account: Account) =>
  malm(
    account,
    ['secrets', 'add', 'anthropic', '--use', 'model', '--from-env', 'ANTHROPIC_API_KEY'],
    {
      env: { ANTHROPIC_API_KEY: placeholderModelKey },
    },
  );
