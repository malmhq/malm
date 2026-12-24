import { EvaluationError } from '../../execution/errors.ts';
import { preparationErrors } from '../errors.ts';
import { sourceErrors } from '../source-errors.ts';
import { InvariantError, sha256 } from '@malm/contracts';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { extract } from 'tar';
import type { EvalConfig, EvalSource, ProviderPreparationSandbox } from '@malm/eval-contracts';
import { sandboxPlatform } from '../runtime/build-image.ts';
import { inspectLinuxExecutable } from '../sources/native-executable/inspect-linux-executable.ts';
import { downloadHostedExecutable } from '../sources/native-executable/download/download.ts';
import { commandNameSchema } from '../sources/native-executable/prepare-native-executable.schema.ts';
import { packNpmPackage } from '../sources/npm/npm-package.ts';
import { downloadBytes } from './download-bytes.ts';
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

const optionalCommand = (config: EvalConfig) =>
  config.interface.kind === 'cli' || config.interface.kind === 'mcp-stdio'
    ? config.interface.command
    : undefined;

const commandOf = (config: EvalConfig) => {
  const raw = optionalCommand(config);
  if (!raw) {
    throw new EvaluationError(preparationErrors.sourceCommandRequired());
  }
  const parsed = commandNameSchema.safeParse(raw);
  if (!parsed.success) {
    throw new EvaluationError(preparationErrors.commandNameInvalid());
  }
  return parsed.data;
};

type NativeSource = Extract<EvalSource, { kind: 'local' | 'download' }>;

const readExecutableBytes = async (input: StageInput, source: NativeSource) => {
  const hosted = currentPreparationDocker();
  if (source.kind === 'local') {
    return readFile(resolve(input.evaluationDirectory, source.path)).catch(() => {
      throw new EvaluationError(sourceErrors.localExecutableUnreadable());
    });
  }
  return hosted
    ? downloadHostedExecutable(source.url, hosted.signal, input.protectedAddresses)
    : downloadBytes(source.url);
};

/** Read or download the one published byte sequence a native source installs. */
const stageExecutable = async (input: StageInput): Promise<StagedExecutable> => {
  const source = input.config.source;
  if (source?.kind !== 'local' && source?.kind !== 'download') {
    throw new InvariantError('A native source is required.');
  }
  const command = commandOf(input.config);
  const hosted = currentPreparationDocker();
  const bytes = await readExecutableBytes(input, source);
  const checksum = createHash('sha256').update(bytes).digest('hex');
  if (source.kind === 'download' && checksum !== source.sha256) {
    throw new EvaluationError(sourceErrors.checksumMismatch());
  }
  inspectLinuxExecutable(bytes, sandboxPlatform(input.provider));
  hosted?.signal.throwIfAborted();
  const path = join(input.preparationDirectory, 'candidate.bin');
  await writeFile(path, bytes, { mode: 0o600 });
  return { path, sha256: checksum, command };
};

/** A packed package keeps its file name: pip reads the name, version and tags from it. */
const stagePackage = async (
  input: StageInput,
  source: Extract<EvalSource, { kind: 'package' }>,
): Promise<StagedSource> => {
  const command = commandOf(input.config);
  const bytes = await readFile(resolve(input.evaluationDirectory, source.path)).catch(() => {
    throw new EvaluationError(sourceErrors.localExecutableUnreadable());
  });
  const checksum = sha256(bytes);
  const path = join(input.preparationDirectory, basename(source.path));
  await writeFile(path, bytes, { mode: 0o600 });
  return {
    identity: { name: command, version: source.version, sha256: checksum },
    executable: { path, sha256: checksum, command },
  };
};

const stagedProject = (config: EvalConfig, path: string): StagedProject => {
  const format = config.interface.kind === 'plugin' ? config.interface.format : undefined;
  return { path, ...(format ? { format } : {}) };
};

type GitSource = Extract<EvalSource, { kind: 'git-repository' | 'marketplace' }>;

const requireGitSource = (config: EvalConfig): GitSource => {
  const source = config.source;
  if (source?.kind !== 'git-repository' && source?.kind !== 'marketplace') {
    throw new InvariantError('A pinned Git source is required.');
  }
  return source;
};

const gitPin = (source: GitSource) => (source.kind === 'marketplace' ? source.marketplace : source);

const gitFolder = async (checkout: string, source: GitSource) =>
  source.kind === 'marketplace'
    ? resolveClaudeMarketplacePlugin(checkout, source.plugin, source.version)
    : (source.directory ?? '');

/** The pinned checkout a Git or marketplace source selects, snapshotted into one folder. */
const stageGitProject = async (input: StageInput) => {
  const config = input.config;
  const source = requireGitSource(config);
  const pin = gitPin(source);
  const checkout = await fetchPublicGitCheckout({
    url: pin.url,
    revision: pin.revision,
    preparationDirectory: input.preparationDirectory,
    provider: input.provider,
    signal: input.signal,
  });
  const folder = await gitFolder(checkout, source);
  const project = join(input.preparationDirectory, 'project');
  const snapshot = await snapshotProject(
    folder ? join(checkout, folder) : checkout,
    source.kind === 'git-repository' ? source.include : undefined,
    project,
  );
  if (config.interface.kind !== 'plugin' && source.kind === 'git-repository' && !source.build) {
    throw new EvaluationError(preparationErrors.gitCommandSourceNeedsBuildShort());
  }
  return {
    project: stagedProject(config, project),
    commit: pin.revision,
    sha256: snapshot.sha256,
  };
};

/** An npm plugin's published tarball, extracted into the folder the sandbox installs. */
const stageNpmPlugin = async (input: StageInput) => {
  const config = input.config;
  const source = config.source;
  if (source?.kind !== 'npm' || config.interface.kind !== 'plugin') {
    throw new InvariantError('An npm plugin source is required.');
  }
  await packNpmPackage({ config, preparationDirectory: input.preparationDirectory });
  const archive = join(input.preparationDirectory, 'candidate.tgz');
  const project = join(input.preparationDirectory, 'project');
  await mkdir(project, { mode: 0o700 });
  await extractPluginArchive(archive, project);
  return {
    project: stagedProject(config, project),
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
        throw new EvaluationError(preparationErrors.pluginArchiveLink());
      }
      if (!_path.startsWith('package/') || _path.split('/').includes('..')) {
        throw new EvaluationError(preparationErrors.pluginArchivePathEscape());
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
    throw new InvariantError('A local plugin source is required.');
  }
  const project = join(input.preparationDirectory, 'project');
  const snapshot = await snapshotProject(
    resolve(input.evaluationDirectory, source.path),
    undefined,
    project,
  );
  return {
    project: stagedProject(config, project),
    sha256: snapshot.sha256,
  };
};

const inspectedPlugin = async (
  config: EvalConfig,
  path: string,
): Promise<Awaited<ReturnType<typeof inspectPlugin>>> => {
  if (config.interface.kind !== 'plugin') {
    throw new EvaluationError(preparationErrors.pluginInterfaceRequired());
  }
  const plugin = await inspectPlugin(path, config.interface);
  requirePluginCompatibility(config.agents.trials, plugin.format);
  return plugin;
};

const stagedPlugin = async (
  input: StageInput,
  staged: { project: StagedProject },
  identity: Omit<StagedIdentity, 'name'>,
): Promise<StagedSource> => {
  const plugin = await inspectedPlugin(input.config, staged.project.path);
  return {
    identity: { name: plugin.identity.name, ...identity },
    project: staged.project,
    plugin,
  };
};

const stageNpmSource = async (
  input: StageInput,
  source: Extract<EvalSource, { kind: 'npm' }>,
): Promise<StagedSource> => {
  if (input.config.interface.kind !== 'plugin') {
    return { identity: { name: source.package, version: source.version } };
  }
  const staged = await stageNpmPlugin(input);
  return stagedPlugin(input, staged, { version: source.version, sha256: staged.sha256 });
};

const stageNativeSource = async (input: StageInput): Promise<StagedSource> => {
  if (input.config.interface.kind !== 'plugin') {
    const executable = await stageExecutable(input);
    return { identity: { name: executable.command, sha256: executable.sha256 }, executable };
  }
  const staged = await stageLocalPlugin(input);
  return stagedPlugin(input, staged, { sha256: staged.sha256 });
};

const stageGitSource = async (input: StageInput): Promise<StagedSource> => {
  const staged = await stageGitProject(input);
  const identity = { sha256: staged.sha256, commit: staged.commit };
  if (input.config.interface.kind !== 'plugin') {
    return {
      identity: { name: optionalCommand(input.config) ?? input.config.name, ...identity },
      project: staged.project,
    };
  }
  return stagedPlugin(input, staged, identity);
};

const unsourced = (config: EvalConfig, command: string | undefined): StagedSource => {
  if (config.interface.kind === 'plugin') {
    throw new EvaluationError(preparationErrors.pluginSourceRequired());
  }
  return {
    identity: {
      name:
        config.interface.kind === 'mcp-http'
          ? config.interface.server_name
          : (command ?? config.name),
    },
  };
};

/** An uploaded or downloaded file, or a registry package the sandbox fetches itself. */
const stageOtherSource = (
  input: StageInput,
  source: Exclude<EvalSource, { kind: 'git-repository' | 'marketplace' }>,
): Promise<StagedSource> | StagedSource => {
  if (source.kind === 'local' || source.kind === 'download') {
    return stageNativeSource(input);
  }
  return source.kind === 'package'
    ? stagePackage(input, source)
    : { identity: { name: source.package, version: source.version } };
};

/**
 * Acquire the source files and describe the interface identity without building or
 * running anything: every trial installs them in its own sandbox instead.
 */
export const stageSource = async (input: StageInput): Promise<StagedSource> => {
  const { config } = input;
  const source: EvalSource | undefined = config.source;
  const hasCommand = optionalCommand(config) !== undefined;
  const command = hasCommand ? commandOf(config) : undefined;
  if (!source) {
    return unsourced(config, command);
  }
  if (source.kind === 'npm') {
    return stageNpmSource(input, source);
  }
  if (source.kind === 'git-repository' || source.kind === 'marketplace') {
    return stageGitSource(input);
  }
  return stageOtherSource(input, source);
};
