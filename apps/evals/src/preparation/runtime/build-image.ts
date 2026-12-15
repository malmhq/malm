import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { PreparedEvalRuntime, ProviderPreparationSandbox } from '@malm/eval-contracts';
import { claudeInstallation } from '../../agents/claude/installation.ts';
import { codexInstallation } from '../../agents/codex/installation.ts';
import { opencodeInstallation } from '../../agents/opencode/installation.ts';
import { evaluationRuntimeFile } from '../../runtime-file.ts';
import { executePreparationDocker as execute } from '../docker/runner.ts';
import { imageExists } from './runtime-images.ts';

const platform = (): 'linux/amd64' | 'linux/arm64' =>
  process.arch === 'arm64' ? 'linux/arm64' : 'linux/amd64';

// Provider sandboxes run on x86-64.
const providerPlatform = 'linux/amd64';

/** The platform trials run on: the provider's, or this machine's for local Docker. */
export const sandboxPlatform = (
  provider: ProviderPreparationSandbox | undefined,
): 'linux/amd64' | 'linux/arm64' => (provider ? providerPlatform : platform());

const digest = (value: string | Uint8Array): string =>
  createHash('sha256').update(value).digest('hex');

/**
 * Every sandbox starts from this one image. It carries all three agent CLIs, the
 * build toolchains a source install may need, the CLI recorder and the MCP
 * readiness check, so no evaluation builds or inherits an image of its own.
 */
const agentInstallations = [claudeInstallation, codexInstallation, opencodeInstallation].sort(
  (left, right) => left.id.localeCompare(right.id),
);

export const runtimeImageAgents = agentInstallations.map(({ id }) => id);

const FROM_RUNTIME_BASE = /^FROM (\S+) AS runtime-base$/u;

/**
 * The same runtime as one Dockerfile stage. A sandbox provider that builds its
 * own image from a Dockerfile (E2B) refuses multi-stage Dockerfiles, so the
 * pinned base, the agent install commands and the readiness files appear
 * inline and every evaluation writes the same bytes. The Go and Rust toolchains
 * are copied from their own stages and so are absent here: a source that needs
 * one fails its own install with its log, named as a limitation in the docs.
 */
export const sandboxDockerfile = (base: string, agent: string): string => {
  const baseLines = base.split('\n');
  const baseStart = baseLines.findIndex((line) => FROM_RUNTIME_BASE.test(line));
  if (baseStart === -1) {
    throw new Error('The runtime base recipe has no runtime-base stage.');
  }
  // A single-stage provider image keeps no stage alias: nothing can copy from it.
  const baseImage = FROM_RUNTIME_BASE.exec(baseLines[baseStart] ?? '')?.[1];
  if (baseImage === undefined) {
    throw new Error('The runtime base recipe has no runtime-base image.');
  }
  const baseFrom = `FROM ${baseImage}`;
  const agentStart = agent.split('\n').findIndex((line) => line === 'FROM runtime-base');
  if (agentStart === -1) {
    throw new Error('The agent recipe does not start from runtime-base.');
  }
  const agentBody = agent
    .split('\n')
    .slice(agentStart + 1)
    .filter((line) => line.trim() !== '' && !line.startsWith('#'));
  return [
    baseFrom,
    ...baseLines.slice(baseStart + 1).filter((line) => !line.startsWith('COPY --from=')),
    ...agentInstallations.flatMap(({ id, stage, setup }) => {
      const kind = id.split('@')[0] ?? id;
      // The agent image copies the CLI directory and links it onto PATH in a
      // second stage; a single-stage image must do both here or `claude
      // --version` and the agent run fail on a missing command.
      return [
        ...stage.split('\n').slice(1),
        `RUN ln -sf /opt/malm/agents/${kind}/bin/${kind} /usr/local/bin/${kind}`,
        ...(setup === '' ? [] : [setup]),
      ];
    }),
    ...agentBody,
    'USER malm',
    'WORKDIR /workspace',
    '',
  ].join('\n');
};

/** The one environment definition a sandbox provider builds once and reuses for every evaluation. */
export const sandboxEnvironmentDefinition = async () => {
  const [base, agent, recorder] = await Promise.all([
    readFile(evaluationRuntimeFile('preparation/runtime/runtime-base.Dockerfile'), 'utf8'),
    readFile(evaluationRuntimeFile('preparation/runtime/agents.Dockerfile'), 'utf8'),
    readFile(evaluationRuntimeFile('evidence/cli-recorder/cli-recorder.mjs')),
  ]);
  return {
    dockerfile: sandboxDockerfile(base, agent),
    readiness: evaluationRuntimeFile('preparation/interfaces/mcp-readiness'),
    recorder,
  };
};

export const runtimeImageRecipe = async () => {
  const [base, agent] = await Promise.all(
    ['runtime-base.Dockerfile', 'agents.Dockerfile'].map((file) =>
      readFile(evaluationRuntimeFile(`preparation/runtime/${file}`), 'utf8'),
    ),
  );
  const recipe = [
    base,
    ...agentInstallations.map(({ stage }) => stage),
    agent,
    ...agentInstallations.flatMap(({ layer, setup }) => [layer, setup]),
    'USER malm\nWORKDIR /workspace\n',
  ].join('\n');
  const readiness = evaluationRuntimeFile('preparation/interfaces/mcp-readiness');
  for (const script of ['inspect-http.mjs', 'inspect-stdio.mjs']) {
    await readFile(join(readiness, script));
  }
  const recorder = await readFile(evaluationRuntimeFile('evidence/cli-recorder/cli-recorder.mjs'));
  const hash = createHash('sha256').update(`${platform()}\n${recipe}`).update(digest(recorder));
  for (const name of (await readdir(readiness)).sort()) {
    hash.update(JSON.stringify([name, digest(await readFile(join(readiness, name)))]));
  }
  const image = `malm-eval-runtime:${hash.digest('hex')}`;
  return { image, recipe, readiness, recorder };
};

/**
 * The runtime record for a provider organization. The provider builds its own image from
 * `sandboxEnvironmentDefinition`, so nothing is built or inspected on the local Docker
 * daemon; the identity is the hash of that definition.
 */
export const providerRuntime = async (): Promise<PreparedEvalRuntime> => {
  const { dockerfile, readiness, recorder } = await sandboxEnvironmentDefinition();
  const hash = createHash('sha256').update(dockerfile).update(digest(recorder));
  for (const name of (await readdir(readiness)).sort()) {
    hash.update(JSON.stringify([name, digest(await readFile(join(readiness, name)))]));
  }
  const id = `sha256:${hash.digest('hex')}`;
  return {
    kind: 'docker',
    image: `malm-eval-runtime:${id.slice('sha256:'.length)}`,
    image_id: id,
    platform: providerPlatform,
    working_directory: '/workspace',
    agent_installations: runtimeImageAgents,
    runtime_digest: id,
  };
};

/** The runtime image identity shared by every evaluation on this platform. */
export const ensureRuntimeImage = async (directory: string): Promise<PreparedEvalRuntime> => {
  const { image, recipe, readiness, recorder } = await runtimeImageRecipe();
  if (!(await imageExists(image))) {
    await cp(readiness, join(directory, 'mcp-readiness-check'), { recursive: true });
    await writeFile(join(directory, 'cli-recorder.mjs'), recorder);
    const dockerfile = join(directory, 'runtime.Dockerfile');
    await writeFile(dockerfile, recipe);
    await execute([
      'build',
      '--platform',
      platform(),
      '--tag',
      image,
      '--file',
      dockerfile,
      directory,
    ]);
  }
  return inspectRuntime(image, runtimeImageAgents);
};

const inspectRuntime = async (image: string, agents: string[]): Promise<PreparedEvalRuntime> => {
  const inspected = await execute(['image', 'inspect', '--format', '{{.Id}}', image]);
  const imageId = inspected.stdout.trim();
  return {
    kind: 'docker',
    image,
    image_id: imageId,
    platform: platform(),
    working_directory: '/workspace',
    agent_installations: agents,
    runtime_digest: imageId,
  };
};
