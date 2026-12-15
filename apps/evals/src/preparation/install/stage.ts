import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { extract } from 'tar';
import { sha256 } from '@malm/contracts';
import type { EvalConfig, EvalSource, ProviderPreparationSandbox } from '@malm/eval-contracts';
import { sandboxPlatform } from '../runtime/build-image.ts';
import { inspectLinuxExecutable } from '../sources/native-executable/inspect-linux-executable.ts';
import { downloadHostedExecutable } from '../sources/native-executable/download/download.ts';
import { commandNameSchema } from '../sources/native-executable/prepare-native-executable.schema.ts';
import { packNpmPackage } from '../sources/npm/npm-package.ts';
import { fetchPublicGitCheckout } from '../sources/git-repository.ts';
import { resolveClaudeMarketplacePlugin } from '../projects/snapshot-public-git.ts';
import { snapshotProject } from '../projects/snapshot-project.ts';
import { inspectPlugin } from '../plugins/inspect-plugin.ts';
import { requirePluginCompatibility } from '../../agents/configure-plugin.ts';
import { currentPreparationDocker } from '../docker/context.ts';
import type { StagedProject } from './install-plan.ts';

/** The declared identity of a candidate, recorded without running the interface. */
export type StagedIdentity = {
  name: string;
  version?: string;
  sha256?: string;
  commit?: string;
};

/** The executable a local or downloaded source contributes, with its verified identity. */
export type StagedExecutable = { path: string; sha256: string; command: string };

export type StagedSource = {
  identity: StagedIdentity;
  executable?: StagedExecutable;
  project?: StagedProject;
  /** The plugin inspection, when the interface is a plugin. */
  plugin?: Awaited<ReturnType<typeof inspectPlugin>>;
};

export type StageInput = {
  evaluationDirectory: string;
  config: EvalConfig;
  preparationDirectory: string;
  environment: NodeJS.ProcessEnv;
  protectedAddresses: readonly string[];
  provider?: ProviderPreparationSandbox | undefined;
  signal?: AbortSignal | undefined;
};

const commandOf = (config: EvalConfig) => {
  const target = config.interface;
  const raw =
    target.kind === 'cli'
      ? target.command
      : target.kind === 'mcp-stdio'
        ? target.command
        : undefined;
  if (!raw) {
    throw new Error('This source needs a CLI or stdio MCP command.');
  }
  const parsed = commandNameSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      'Set the interface command to a single executable name, such as my-cli. Malm installs the interface under that name; do not use an absolute path or a shell command.',
    );
  }
  return parsed.data;
};

/** Public HTTPS download with redirects, never accepting credentials or a downgrade. */
const downloadBytes = async (sourceUrl: string): Promise<Buffer> => {
  let url = new URL(sourceUrl);
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new Error('Executable downloads require HTTPS URLs without embedded credentials.');
    }
    const response = await fetch(url, { redirect: 'manual' }).catch(() => {
      throw new Error(
        'Could not reach the executable release host. Check the public HTTPS URL, network connection and certificate trust, then retry setup.',
      );
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('The executable download redirected without a destination.');
      }
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        `Executable download returned HTTP ${String(response.status)}. Check the public release URL and retry setup.`,
      );
    }
    return Buffer.from(await response.arrayBuffer());
  }
  throw new Error(
    'Executable download exceeded five redirects. Use a direct HTTPS release-asset URL.',
  );
};

/** Read or download the one published byte sequence a native source installs. */
const stageExecutable = async (input: StageInput): Promise<StagedExecutable> => {
  const source = input.config.source;
  if (source?.kind !== 'local' && source?.kind !== 'download') {
    throw new Error('A native source is required.');
  }
  const command = commandOf(input.config);
  const hosted = currentPreparationDocker();
  const bytes =
    source.kind === 'local'
      ? await readFile(resolve(input.evaluationDirectory, source.path)).catch(() => {
          throw new Error(
            'The local executable cannot be read. Check source.path relative to eval.json and file permissions, then retry setup.',
          );
        })
      : hosted
        ? await downloadHostedExecutable(source.url, hosted.signal, input.protectedAddresses)
        : await downloadBytes(source.url);
  const checksum = createHash('sha256').update(bytes).digest('hex');
  if (source.kind === 'download' && checksum !== source.sha256) {
    throw new Error(
      'Downloaded executable SHA-256 does not match source.sha256. Nothing was installed. Verify the release URL and checksum from the publisher; do not replace the checksum merely to bypass this check.',
    );
  }
  inspectLinuxExecutable(bytes, sandboxPlatform(input.provider));
  hosted?.signal.throwIfAborted();
  const path = join(input.preparationDirectory, 'candidate.bin');
  await writeFile(path, bytes, { mode: 0o600 });
  return { path, sha256: checksum, command };
};

/** The pinned checkout a Git or marketplace source selects, snapshotted into one folder. */
const stageGitProject = async (input: StageInput) => {
  const config = input.config;
  const source = config.source;
  if (source?.kind !== 'git-repository' && source?.kind !== 'marketplace') {
    throw new Error('A pinned Git source is required.');
  }
  const pin = source.kind === 'marketplace' ? source.marketplace : source;
  const checkout = await fetchPublicGitCheckout({
    url: pin.url,
    revision: pin.revision,
    preparationDirectory: input.preparationDirectory,
    provider: input.provider,
    signal: input.signal,
  });
  const folder =
    source.kind === 'marketplace'
      ? await resolveClaudeMarketplacePlugin(checkout, source.plugin, source.version)
      : (source.directory ?? '');
  const project = join(input.preparationDirectory, 'project');
  const snapshot = await snapshotProject(
    folder ? join(checkout, folder) : checkout,
    source.kind === 'git-repository' ? source.include : undefined,
    project,
  );
  if (config.interface.kind !== 'plugin' && source.kind === 'git-repository' && !source.build) {
    throw new Error('A Git command source requires source.build.');
  }
  const format = config.interface.kind === 'plugin' ? config.interface.format : undefined;
  return {
    project: { path: project, ...(format ? { format } : {}) } satisfies StagedProject,
    commit: pin.revision,
    sha256: snapshot.sha256,
  };
};

/** An npm plugin's published tarball, extracted into the folder the sandbox installs. */
const stageNpmPlugin = async (input: StageInput) => {
  const config = input.config;
  const source = config.source;
  if (source?.kind !== 'npm' || config.interface.kind !== 'plugin') {
    throw new Error('An npm plugin source is required.');
  }
  await packNpmPackage({ config, preparationDirectory: input.preparationDirectory });
  const archive = join(input.preparationDirectory, 'candidate.tgz');
  const project = join(input.preparationDirectory, 'project');
  await mkdir(project, { mode: 0o700 });
  await extractPluginArchive(archive, project);
  return {
    project: {
      path: project,
      ...(config.interface.format ? { format: config.interface.format } : {}),
    } satisfies StagedProject,
    sha256: sha256(await readFile(archive)),
    version: source.version,
  };
};

/** Extract a plugin tarball without links or paths outside package/. */
const extractPluginArchive = async (archive: string, project: string) => {
  await extract({
    file: archive,
    cwd: project,
    strip: 1,
    strict: true,
    filter: (_path, entry) => {
      if (!('type' in entry) || !['File', 'Directory'].includes(entry.type)) {
        throw new Error(
          'Plugin archives must contain regular files and directories; links are not supported.',
        );
      }
      if (!_path.startsWith('package/') || _path.split('/').includes('..')) {
        throw new Error('Plugin archive paths must remain inside package/.');
      }
      return true;
    },
  });
};

/** An uploaded plugin folder, copied as a snapshot so its files cannot change midway. */
const stageLocalPlugin = async (input: StageInput) => {
  const config = input.config;
  const source = config.source;
  if (source?.kind !== 'local') {
    throw new Error('A local plugin source is required.');
  }
  const target = config.interface;
  const project = join(input.preparationDirectory, 'project');
  const snapshot = await snapshotProject(
    resolve(input.evaluationDirectory, source.path),
    undefined,
    project,
  );
  return {
    project: {
      path: project,
      ...(target.kind === 'plugin' && target.format ? { format: target.format } : {}),
    } satisfies StagedProject,
    sha256: snapshot.sha256,
  };
};

const inspectedPlugin = async (
  config: EvalConfig,
  path: string,
): Promise<Awaited<ReturnType<typeof inspectPlugin>>> => {
  if (config.interface.kind !== 'plugin') {
    throw new Error('A plugin project requires a plugin interface.');
  }
  const plugin = await inspectPlugin(path, config.interface);
  requirePluginCompatibility(config.agents.trials, plugin.format);
  return plugin;
};

/**
 * Acquire the source files and describe the interface identity without building or
 * running anything: every trial installs them in its own sandbox instead.
 */
export const stageSource = async (input: StageInput): Promise<StagedSource> => {
  const { config } = input;
  const source: EvalSource | undefined = config.source;
  const plugin = config.interface.kind === 'plugin';
  const command =
    config.interface.kind === 'cli' || config.interface.kind === 'mcp-stdio'
      ? commandOf(config)
      : undefined;
  if (!source) {
    if (plugin) {
      throw new Error(
        'A plugin evaluation requires a source: a pinned npm package, Git commit, marketplace plugin or local folder.',
      );
    }
    return {
      identity: {
        name:
          config.interface.kind === 'mcp-http'
            ? config.interface.server_name
            : (command ?? config.name),
      },
    };
  }
  switch (source.kind) {
    case 'npm': {
      if (!plugin) {
        return { identity: { name: source.package, version: source.version } };
      }
      const staged = await stageNpmPlugin(input);
      const inspected = await inspectedPlugin(config, staged.project.path);
      return {
        identity: { name: inspected.identity.name, version: source.version, sha256: staged.sha256 },
        project: staged.project,
        plugin: inspected,
      };
    }
    case 'pypi':
    case 'go':
    case 'cargo':
      return { identity: { name: source.package, version: source.version } };
    case 'local':
    case 'download': {
      if (!plugin) {
        const executable = await stageExecutable(input);
        return { identity: { name: executable.command, sha256: executable.sha256 }, executable };
      }
      const staged = await stageLocalPlugin(input);
      const inspected = await inspectedPlugin(config, staged.project.path);
      return {
        identity: { name: inspected.identity.name, sha256: staged.sha256 },
        project: staged.project,
        plugin: inspected,
      };
    }
    case 'git-repository':
    case 'marketplace': {
      const staged = await stageGitProject(input);
      if (!plugin) {
        return {
          identity: { name: command ?? config.name, sha256: staged.sha256, commit: staged.commit },
          project: staged.project,
        };
      }
      const inspected = await inspectedPlugin(config, staged.project.path);
      return {
        identity: { name: inspected.identity.name, sha256: staged.sha256, commit: staged.commit },
        project: staged.project,
        plugin: inspected,
      };
    }
  }
};
