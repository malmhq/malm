import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { runtimeRegistryReference } from '@malm/eval-contracts';
import type { PreparedEvalRuntime } from '@malm/eval-contracts';
import { claudeInstallation } from '../../agents/claude/installation.ts';
import { codexInstallation } from '../../agents/codex/installation.ts';
import { opencodeInstallation } from '../../agents/opencode/installation.ts';
import { evaluationRuntimeFile } from '../../runtime-file.ts';
import { executePreparationDocker as execute } from '../docker/runner.ts';
import { currentPreparationDocker } from '../docker/context.ts';
import { preparationPodRegistryHost } from '../pod-mode.ts';
import { imageExists, readRuntimeImages, selectRuntimeImage } from './runtime-images.ts';

const platform = (): 'linux/amd64' | 'linux/arm64' =>
  process.arch === 'arm64' ? 'linux/arm64' : 'linux/amd64';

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

const FROM_RUNTIME_BASE = /^FROM \S+ AS runtime-base$/u;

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
  const baseFrom = baseLines[baseStart];
  if (baseFrom === undefined) {
    throw new Error('The runtime base recipe has no runtime-base stage.');
  }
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
    ...agentInstallations.flatMap(({ stage, layer, setup }) => [
      ...stage.split('\n').slice(1),
      ...layer.split('\n').filter((line) => line.startsWith('RUN ')),
      ...(setup === '' ? [] : [setup]),
    ]),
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

/** The runtime image identity shared by every evaluation on this platform. */
export const ensureRuntimeImage = async (directory: string): Promise<PreparedEvalRuntime> => {
  if (currentPreparationDocker()) {
    // A deploy already pushes and verifies these images by digest, and every
    // sandbox pulls its image from the registry, so there is no local image.
    const catalog = await readRuntimeImages();
    const image = selectRuntimeImage(catalog.images, 'agent', runtimeImageAgents);
    return {
      kind: 'docker',
      image: runtimeRegistryReference(preparationPodRegistryHost(), image.image_id),
      image_id: image.image_id,
      platform: catalog.platform,
      working_directory: '/workspace',
      agent_installations: image.installations,
      runtime_digest: image.image_id,
    };
  }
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
