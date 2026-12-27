/**
 * Inputs for the in-sandbox flows: the small evals under `evals/`, a Linux
 * executable that matches the Docker host's platform, and the trial secret.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { malm, repoRoot } from './cli.ts';
import { setupDirectory } from './runs.ts';
import { evalFileSchema, executionRecordSchema, matrixFileSchema } from './shapes.schema.ts';
import { scratchDirectory } from './scratch.ts';
import type { Account } from './cli.ts';

const exec = promisify(execFile);

/** A synthetic value; `evals/trial-secret` checks the sha-256 of this value's digest. */
export const trialSecretValue = 'bb-secret-7f3a91c2e84d5b60';
export const trialSecretName = 'black-box-token';

export const addTrialSecret = (account: Account) =>
  malm(
    account,
    [
      'secrets',
      'add',
      trialSecretName,
      '--use',
      'trial',
      '--destination',
      'https://example.com',
      '--from-env',
      'BLACK_BOX_SECRET_VALUE',
    ],
    { env: { BLACK_BOX_SECRET_VALUE: trialSecretValue } },
  );

/** jq 1.7.1, one build per sandbox platform. */
const jqBuilds = {
  x86_64: {
    url: 'https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-linux-amd64',
    sha256: '5942c9b0934e510ee61eb3e30273f1b3fe2590df93933a93d7c58b81d19c8ff5',
  },
  aarch64: {
    url: 'https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-linux-arm64',
    sha256: '4dd2d8a0661df0b22f1bb9a1f9830f06b6f3b8f7d91211a1ef5d7c4f06a8b4a5',
  },
} as const;

/** The jq build for the Linux platform Docker runs trials on. */
const jqForDocker = async () => {
  const { stdout } = await exec('docker', ['info', '--format', '{{.Architecture}}']);
  const architecture = stdout.trim();
  if (architecture !== 'x86_64' && architecture !== 'aarch64') {
    throw new Error(`No jq build is pinned for Docker platform ${architecture}.`);
  }
  return jqBuilds[architecture];
};

/** Copy `evals/<name>` (with its sibling files) into a scratch directory. */
export const copyEval = async (name: string) => {
  const directory = await scratchDirectory(`malm-black-box-${name}-`);
  await cp(join(repoRoot, 'tests/black-box/evals', name), directory, { recursive: true });
  return directory;
};

/** Every file under a directory, relative to it. */
const filesUnder = async (directory: string) =>
  (await readdir(directory, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1));

/** Set up `evals/<name>`; `prepare` may change the copy and returns the input files to upload. */
export const setupSandboxEval = async (
  account: Account,
  name: string,
  prepare?: (directory: string) => Promise<readonly string[]>,
) => {
  const directory = await copyEval(name);
  return setupDirectory(account, directory, (await prepare?.(directory)) ?? []);
};

/** Two agents by two scenarios: `evals/setup-script-fails` plus a scenario with no setup script. */
export const useSkippedAgentMatrix = async (directory: string) => {
  const path = join(directory, 'eval.json');
  const config = matrixFileSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  const [agent] = config.agents.trials;
  const [failing] = config.scenarios;
  // Check ids are unique across the file, so the copy takes its own.
  const working = {
    ...failing,
    id: 'setup-script-works',
    preparation: undefined,
    requirements: failing?.requirements.map((item) => ({ ...item, id: `works-${item.id}` })),
  };
  await writeFile(
    path,
    JSON.stringify({
      ...config,
      // One entry per harness, model and host; the fake answers any model name.
      agents: { trials: [agent, { ...agent, model: 'anthropic/claude-haiku-5-5' }] },
      scenarios: [working, failing],
    }),
  );
  return ['prepare.sh'];
};

/** What the server's controller logged, both streams. */
export const controllerLog = async (account: Account) => {
  const { stdout, stderr } = await exec('docker', ['logs', `${account.project}-controller-1`], {
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout + stderr;
};

/** `evals/download-native` points at the build for this host's Docker platform. */
export const useDownloadedJq = async (directory: string) => {
  const build = await jqForDocker();
  const path = join(directory, 'eval.json');
  const config = evalFileSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  const source = { kind: 'download', url: build.url, sha256: build.sha256 };
  await writeFile(path, JSON.stringify({ ...config, source }));
  return [];
};

/** `evals/cli-local` ships jq as a local executable, fetched and checked here. */
export const useLocalJq = async (directory: string) => {
  const build = await jqForDocker();
  const response = await fetch(build.url);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== build.sha256) {
    throw new Error('The downloaded jq does not match its pinned checksum.');
  }
  await writeFile(join(directory, 'jq'), bytes);
  await chmod(join(directory, 'jq'), 0o755);
  return ['jq'];
};

/** The plugin's files are inputs: setup uploads only what it is told to. */
export const usePluginFolder = (directory: string) =>
  filesUnder(join(directory, 'plugin')).then((files) => files.map((file) => join('plugin', file)));

/** Every file under a download holds the bytes it was asked about, or none do. */
export const filesContaining = async (directory: string, text: string) => {
  const needle = Buffer.from(text);
  const found: string[] = [];
  for (const file of await filesUnder(directory)) {
    if ((await readFile(join(directory, file))).includes(needle)) {
      found.push(file);
    }
  }
  return found.sort();
};

/** The secret each env entry of the eval names, as the download's execution record keeps it. */
export const recordedSecrets = async (output: string) => {
  const record = executionRecordSchema.parse(
    JSON.parse(await readFile(join(output, 'trial-results/0/execution.json'), 'utf8')),
  );
  return Object.fromEntries(
    Object.entries(record.config.env).flatMap(([name, entry]) =>
      entry.secret === undefined ? [] : [[name, entry.secret]],
    ),
  );
};
