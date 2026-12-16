/**
 * One Malm server for a whole flow file: the fake model, a temporary home, a
 * non-default port and `malm server up`/`down`. Nothing here touches `~/.malm`
 * or a server this file did not start.
 */
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { malm, readApiKey, repoRoot } from './cli.ts';
import { serverLeftovers } from './runs.ts';
import { removeScratch, scratchDirectory } from './scratch.ts';
import type { Account, CliResult } from './cli.ts';

const exec = promisify(execFile);

/** A model key the fake never checks; it only has to exist as the stored secret. */
const placeholderModelKey = 'sk-ant-placeholder-keyless-black-box-0000';

const placeholderOpenAiKey = 'sk-placeholder-keyless-black-box-0000';

export const freePort = () =>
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

const privateIpv4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/u;

/**
 * Where a container reaches the fake on this host. The analyst's reviewer accepts
 * only a private IPv4 origin, so a name such as `host.docker.internal` will not do.
 * Linux uses the default bridge's gateway. macOS has no fixed address: the first
 * private address of this host that a container can really reach is used.
 */
const hostForContainers = async (fakePort: number) => {
  if (process.platform !== 'linux') {
    const candidates = Object.values(networkInterfaces())
      .flat()
      .flatMap((entry) =>
        entry?.family === 'IPv4' && !entry.internal && privateIpv4.test(entry.address)
          ? [entry.address]
          : [],
      );
    for (const address of candidates) {
      const reached = await exec('docker', [
        'run',
        '--rm',
        'alpine',
        'wget',
        '-q',
        '-T',
        '3',
        '-O',
        '/dev/null',
        `http://${address}:${String(fakePort)}/`,
      ]).then(
        () => true,
        () => false,
      );
      if (reached) {
        return address;
      }
    }
    throw new Error('No private IPv4 address of this host is reachable from a container.');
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

/**
 * With MALM_BLACK_BOX_LOGS set (CI), keep the logs of the Malm server's
 * containers and of any trial or reviewer container still present.
 */
const saveContainerLogs = async (project: string) => {
  const directory = process.env['MALM_BLACK_BOX_LOGS'];
  if (directory === undefined) {
    return;
  }
  await mkdir(directory, { recursive: true });
  const names = new Set<string>();
  for (const filter of [
    `label=com.docker.compose.project=${project}`,
    'label=com.malm.evaluation-run',
  ]) {
    const { stdout } = await exec('docker', [
      'ps',
      '--all',
      '--format',
      '{{.Names}}',
      '--filter',
      filter,
    ]);
    for (const name of stdout.split('\n').filter((line) => line.trim() !== '')) {
      names.add(name);
    }
  }
  for (const name of names) {
    const log = await exec('docker', ['logs', name]).catch((error: unknown) => ({
      stdout: String(error),
      stderr: '',
    }));
    await writeFile(join(directory, `${name}.log`), `${log.stdout}\n${log.stderr}`);
  }
};

/** A Compose project of its own, so a stack never touches a server a developer runs. */
export const uniqueProject = () => `malm-bb-${randomBytes(4).toString('hex')}`;

/** Keep one server's logs, then stop it; safe after the test already ran `server down`. */
export const tearDown = async (account: Account) => {
  await saveContainerLogs(account.project);
  // A test may already have run `server down`; a second one has nothing to remove.
  const down = await malm({ ...account, origin: '', apiKey: null }, ['server', 'down'], {
    timeoutMs: 300_000,
  }).catch((error: unknown) => {
    console.warn(`malm server down failed: ${String(error)}`);
    return undefined;
  });
  if (down !== undefined && down.code !== 0) {
    console.warn(`malm server down exited ${String(down.code)}: ${down.stdout}`);
  }
  const remaining = await serverLeftovers(account.project);
  if (remaining.length > 0) {
    console.warn(`Malm containers or volumes remain: ${remaining.join(', ')}`);
  }
};

export type Stack = {
  readonly account: Account;
  readonly port: number;
  readonly up: CliResult;
  /** The environment every `server up` needs to keep trials pointed at the fake model. */
  readonly modelEnv: NodeJS.ProcessEnv;
  /** Keep container logs now, while a failing test's containers still exist. */
  readonly saveLogs: () => Promise<void>;
  /** Stop the server, the fake and the temporary home; safe to call after `server down`. */
  readonly dispose: () => Promise<void>;
};

/** Start the fake model and `malm server up` on a free port with a temporary home. */
export const startStack = async (): Promise<Stack> => {
  const home = await scratchDirectory('malm-black-box-');
  const project = uniqueProject();
  let fake: ChildProcess | undefined;
  const dispose = async () => {
    fake?.kill();
    try {
      await tearDown({ home, project, origin: '', apiKey: null });
    } finally {
      await removeScratch();
    }
  };
  try {
    const [port, fakePort] = await Promise.all([freePort(), freePort()]);
    fake = await startFakeModel(fakePort);
    const host = await hostForContainers(fakePort);
    const unauthenticated: Account = {
      home,
      project,
      origin: `http://127.0.0.1:${String(port)}`,
      apiKey: null,
    };
    const modelEnv = { MALM_LOCAL_MODEL_URL: `http://${host}:${String(fakePort)}` };
    const up = await malm(unauthenticated, ['server', 'up', '--port', String(port)], {
      // `server up` builds from the checkout it runs in.
      cwd: repoRoot,
      env: modelEnv,
      timeoutMs: 1_500_000,
    });
    if (!up.envelope.ok) {
      throw new Error(`malm server up failed: ${up.stdout}`);
    }
    return {
      account: { ...unauthenticated, apiKey: await readApiKey(home) },
      port,
      up,
      modelEnv,
      saveLogs: () => saveContainerLogs(project),
      dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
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

/** The same for an OpenAI model, which Codex calls. */
export const addPlaceholderOpenAiSecret = (account: Account) =>
  malm(account, ['secrets', 'add', 'openai', '--use', 'model', '--from-env', 'OPENAI_API_KEY'], {
    env: { OPENAI_API_KEY: placeholderOpenAiKey },
  });
