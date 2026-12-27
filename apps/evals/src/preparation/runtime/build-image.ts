import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { PreparedEvalRuntime, ProviderPreparationSandbox } from '@malm/eval-contracts';
import { claudeInstallation } from '../../agents/claude/installation.ts';
import { codexInstallation } from '../../agents/codex/installation.ts';
import { opencodeInstallation } from '../../agents/opencode/installation.ts';
import { evaluationRuntimeFile } from '../../runtime-file.ts';
import { executePreparationDocker as execute } from '../docker/runner.ts';
import { imageExists, pullReleasedImage } from './runtime-images.ts';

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

const runtimeFile = (file: string) => evaluationRuntimeFile(`preparation/runtime/${file}`);

/** The script files each runtime Dockerfile copies from its build context, by file name. */
export const runtimeScripts = async (
  installations: readonly { kind: string; script: string }[],
): Promise<Record<string, string>> => ({
  'runtime-base.sh': await readFile(runtimeFile('runtime-base.sh'), 'utf8'),
  ...Object.fromEntries(installations.map(({ kind, script }) => [`install-${kind}.sh`, script])),
});

/** The Dockerfile line pair that runs one agent installation script. */
export const installLines = ({ kind }: { kind: string }) =>
  `COPY install-${kind}.sh /tmp/malm/install-${kind}.sh\nRUN bash /tmp/malm/install-${kind}.sh`;

/**
 * The whole runtime as one Dockerfile, built locally or replayed by a provider on its
 * own machine. After the pinned base image it holds only COPY, RUN, ENV, WORKDIR and
 * USER, and every evaluation writes the same bytes.
 */
export const sandboxEnvironmentDefinition = async ({ docker = false } = {}) => {
  const [base, agent, scripts, recorder, dockerScript] = await Promise.all([
    readFile(runtimeFile('runtime-base.Dockerfile'), 'utf8'),
    readFile(runtimeFile('agents.Dockerfile'), 'utf8'),
    runtimeScripts(agentInstallations),
    readFile(evaluationRuntimeFile('evidence/cli-recorder/cli-recorder.mjs')),
    docker ? readFile(runtimeFile('runtime-docker.sh'), 'utf8') : undefined,
  ]);
  return {
    dockerfile: [
      base,
      ...agentInstallations.map(installLines),
      agent,
      ...(dockerScript
        ? [
            // Not under /tmp: E2B's builder empties it between a cached COPY and the next RUN.
            'COPY runtime-docker.sh /opt/malm/runtime-docker.sh\nRUN bash /opt/malm/runtime-docker.sh',
          ]
        : []),
      'USER malm\nWORKDIR /workspace\n',
    ].join('\n'),
    scripts: dockerScript ? { ...scripts, 'runtime-docker.sh': dockerScript } : scripts,
    readiness: evaluationRuntimeFile('preparation/interfaces/mcp-readiness'),
    recorder,
  };
};

const runtimeHash = async (
  {
    dockerfile,
    scripts,
    readiness,
    recorder,
  }: Awaited<ReturnType<typeof sandboxEnvironmentDefinition>>,
  seed: string,
) => {
  const hash = createHash('sha256')
    .update(seed)
    .update(dockerfile)
    .update(JSON.stringify(scripts))
    .update(digest(recorder));
  for (const name of (await readdir(readiness)).sort()) {
    hash.update(JSON.stringify([name, digest(await readFile(join(readiness, name)))]));
  }
  return hash.digest('hex');
};

export const runtimeImageRecipe = async () => {
  const definition = await sandboxEnvironmentDefinition();
  return {
    ...definition,
    image: `malm-eval-runtime:${await runtimeHash(definition, `${platform()}\n`)}`,
  };
};

/**
 * The runtime record for a provider organization. The provider builds its own image from
 * `sandboxEnvironmentDefinition`, so nothing is built or inspected on the local Docker
 * daemon; the identity is the hash of that definition.
 */
export const providerRuntime = async ({ docker = false } = {}): Promise<PreparedEvalRuntime> => {
  const id = `sha256:${await runtimeHash(await sandboxEnvironmentDefinition({ docker }), '')}`;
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
  const { image, dockerfile: recipe, scripts, readiness, recorder } = await runtimeImageRecipe();
  if (!(await imageExists(image)) && !(await pullReleasedImage(image))) {
    await cp(readiness, join(directory, 'mcp-readiness-check'), { recursive: true });
    await writeFile(join(directory, 'cli-recorder.mjs'), recorder);
    await Promise.all(
      Object.entries(scripts).map(([name, script]) => writeFile(join(directory, name), script)),
    );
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
