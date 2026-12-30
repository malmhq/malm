import type { EvalConfig, EvalSource, PreparedInstall, PluginFormat } from '@malm/eval-contracts';
import { EvaluationError, type FailureDetail } from '../../execution/errors.ts';
import { preparationErrors } from '../errors.ts';
import { InvariantError } from '@malm/contracts';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { executableName, trialEnvCarrier } from '@malm/eval-contracts';
import { modelCredentialNames } from '../../credentials.ts';
import { projectLines } from './build-lines.ts';
import { npmIsolationFlags } from './npm-isolation.ts';
import { quote } from './shell-quote.ts';

/** Where the sandbox keeps the install script and the uploaded files. */
export const INSTALL_DIRECTORY = '/opt/malm/install';
export const UPLOAD_DIRECTORY = `${INSTALL_DIRECTORY}/upload`;
/** The file the sandbox executes; every trial runs it as root before the agent starts. */
export const INSTALL_SCRIPT_NAME = 'install.sh';
/** The sandbox copy of the evaluation's inputs, where setup script files run from. */
const SETUP_INPUTS_DIRECTORY = `${UPLOAD_DIRECTORY}/inputs`;

/**
 * The trial's own secret names a setup step may read. An agent's credential is
 * delivered to the agent by its own binding, so setup never reads it, directly
 * or through a `from_env` alias. Host variables the caller must withhold (model
 * bindings, plan-blocked names) are excluded the same way.
 */
export const setupEnvironmentNames = (
  config: Pick<EvalConfig, 'env' | 'agents'>,
  excludedHostVariables: readonly string[] = [],
) => {
  const excluded = new Set([...modelCredentialNames(config), ...excludedHostVariables]);
  return Object.entries(config.env ?? {})
    .filter(
      ([name, value]) => !excluded.has(name) && !('kind' in value && excluded.has(value.from_env)),
    )
    .map(([name]) => name);
};

/** Each setup name with the launcher variable that carries its value. */
export const setupEnvironmentCarriers = (
  config: Pick<EvalConfig, 'env' | 'agents'>,
  excludedHostVariables: readonly string[] = [],
) =>
  Object.fromEntries(
    setupEnvironmentNames(config, excludedHostVariables).map((name) => [
      name,
      trialEnvCarrier(name),
    ]),
  );

/**
 * environment.docker: the daemon runs before setup, and the agent's user may use it without
 * sudo. That group is root-equivalent inside the sandbox.
 */
const dockerLines = (config: EvalConfig) =>
  config.environment?.docker
    ? [
        '# eval.json environment.docker',
        'docker info >/dev/null 2>&1 || systemctl start docker || service docker start || true',
        'for _ in $(seq 30); do docker info >/dev/null 2>&1 && break; sleep 1; done',
        'docker info >/dev/null',
        'docker compose version >/dev/null',
        'usermod -aG docker malm',
      ]
    : [];

/** Commands the recorder wraps once every setup step has finished. */ export const recordedCommands =
  (config: Pick<EvalConfig, 'interface'>, command?: string): string[] => {
    const pluginCommands =
      config.interface.kind === 'plugin' ? (config.interface.commands ?? []) : [];
    const commands =
      config.interface.kind === 'cli' ? [command ?? config.interface.command] : pluginCommands;
    for (const entry of commands) {
      executableName.parse(entry);
    }
    if (new Set(commands).size !== commands.length) {
      throw new EvaluationError(preparationErrors.recorderCommandsNotUnique());
    }
    return commands;
  };

/** One uploaded file or folder: where the host keeps it and where the sandbox reads it. */
export type InstallUpload = { source: string; target: string };

export type InstallPlan = PreparedInstall & { uploads: InstallUpload[] };

/** A folder preparation staged, with the plugin format when the interface is one. */
export type StagedProject = {
  path: string;
  format?: PluginFormat | undefined;
};

export type InstallPlanInput = {
  config: EvalConfig;
  /** The executable preparation staged for a local or downloaded CLI. */
  executable?: { path: string; sha256: string; command: string } | undefined;
  /** The project folder preparation staged for a plugin or a Git build. */
  project?: StagedProject | undefined;
  /** The copy of the uploaded inputs, staged when eval.json setup names a script file. */
  inputs?: string | undefined;
};

const projectUpload = (project: StagedProject): InstallUpload => ({
  source: project.path,
  target: `${UPLOAD_DIRECTORY}/project`,
});

const executableUpload = (path: string): InstallUpload => ({
  source: path,
  target: `${UPLOAD_DIRECTORY}/${basename(path)}`,
});

const marketplaceScript = (format: PluginFormat | undefined) => `const fs = require('fs');
for (const file of ${JSON.stringify(format === 'codex' ? ['.codex-plugin/plugin.json', 'plugin.json'] : ['plugin.json', '.codex-plugin/plugin.json'])}) {
  if (!fs.existsSync(file)) continue;
  const name = JSON.parse(fs.readFileSync(file, 'utf8')).name;
  const plugin = { name, source: { source: 'local', path: './plugin' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' };
  fs.mkdirSync('/opt/malm/.agents/plugins', { recursive: true });
  fs.writeFileSync('/opt/malm/.agents/plugins/marketplace.json', JSON.stringify({ name: 'malm-evaluation', plugins: [plugin] }));
  break;
}`;

const pluginLines = (config: EvalConfig, project: StagedProject) => {
  const format = project.format;
  // Claude and OpenCode never read a Codex marketplace, so their packages are not parsed for one.
  const codexLoads = format === undefined || format === 'codex' || format === 'agent-plugins';
  const lines = [
    'mkdir -p /opt/malm/plugin',
    `cp -a ${UPLOAD_DIRECTORY}/project/. /opt/malm/plugin/`,
    // A plugin package may ship dependencies; its own bin entries become the tool commands.
    `cd /opt/malm/plugin && if [ -f package.json ]; then if [ -f package-lock.json ]; then npm ci --foreground-scripts --no-audit --no-fund; else npm install --foreground-scripts --no-audit --no-fund; fi && npm link --ignore-scripts --no-audit --no-fund; fi`,
    'chown -R malm:malm /opt/malm/plugin',
  ];
  if (codexLoads) {
    lines.push(
      `cd /opt/malm/plugin && node -e 'eval(Buffer.from("${Buffer.from(marketplaceScript(format)).toString('base64')}", "base64").toString())'`,
    );
  }
  for (const command of config.interface.kind === 'plugin'
    ? (config.interface.commands ?? [])
    : []) {
    lines.push(
      `if [ -x /opt/malm/plugin/node_modules/.bin/${command} ]; then ln -sf /opt/malm/plugin/node_modules/.bin/${command} /usr/local/bin/${command}; fi`,
    );
  }
  return lines;
};

const npmInstall = (pkg: string, spec: string) =>
  `npm install --global --foreground-scripts --no-audit --no-fund ${npmIsolationFlags(pkg).map(quote).join(' ')} ${quote(spec)}`;

const npmLines = (source: Extract<EvalSource, { kind: 'npm' }>) => [
  npmInstall(source.package, `${source.package}@${source.version}`),
];

const pipLines = (spec: string, command: string) => [
  'python3 -m venv /opt/malm/candidate-python',
  `/opt/malm/candidate-python/bin/python -m pip --isolated install --index-url https://pypi.org/simple --only-binary=:all: --no-cache-dir --disable-pip-version-check ${quote(spec)}`,
  `chmod -R a+rX /opt/malm/candidate-python`,
  `ln -sf /opt/malm/candidate-python/bin/${executableName.parse(command)} /usr/local/bin/${executableName.parse(command)}`,
];

const pypiLines = (source: Extract<EvalSource, { kind: 'pypi' }>, command: string) =>
  pipLines(`${source.package}==${source.version}`, command);

/** An uploaded package installs like a published one; its dependencies still come from the registry. */
const packageLines = (path: string, command: string) => {
  const file = `${UPLOAD_DIRECTORY}/${basename(path)}`;
  return file.endsWith('.whl') ? pipLines(file, command) : [npmInstall('', file)];
};

const goLines = (source: Extract<EvalSource, { kind: 'go' }>) => [
  `GOBIN=/usr/local/bin go install ${quote(`${source.package}@${source.version}`)}`,
];

const cargoLines = (source: Extract<EvalSource, { kind: 'cargo' }>, command: string) => [
  `cargo install --locked --version ${quote(`=${source.version}`)} --bin ${executableName.parse(command)} --root /opt/malm/candidate ${quote(source.package)}`,
  `chmod -R a+rX /opt/malm/candidate`,
  `ln -sf /opt/malm/candidate/bin/${executableName.parse(command)} /usr/local/bin/${executableName.parse(command)}`,
];

const executableLines = (command: string, from: string) => [
  `install -m 0555 ${from} /opt/malm/candidate-bin/${executableName.parse(command)}`,
  `ln -sf /opt/malm/candidate-bin/${executableName.parse(command)} /usr/local/bin/${executableName.parse(command)}`,
];

type SourceLines = { lines: string[]; command?: string };
type RegistrySource = Extract<EvalSource, { kind: 'npm' | 'pypi' | 'go' | 'cargo' }>;

const requireCommand = (command: string | undefined, error: FailureDetail) => {
  if (!command) {
    throw new EvaluationError(error);
  }
  return command;
};

const registryLines = (source: RegistrySource, command: string | undefined): SourceLines => {
  switch (source.kind) {
    case 'npm':
      return { lines: npmLines(source), command: command ?? '' };
    case 'pypi': {
      const required = requireCommand(command, preparationErrors.pythonCommandRequired());
      return { lines: pypiLines(source, required), command: required };
    }
    case 'go': {
      const required = requireCommand(command, preparationErrors.goCommandRequired());
      return { lines: goLines(source), command: required };
    }
    case 'cargo': {
      const required = requireCommand(command, preparationErrors.rustCommandRequired());
      return { lines: cargoLines(source, required), command: required };
    }
  }
};

const gitSourceLines = (
  input: InstallPlanInput,
  source: Extract<EvalSource, { kind: 'git-repository' }>,
  command: string | undefined,
): SourceLines => {
  if (!input.project) {
    throw new InvariantError('A Git project must be staged before installation.');
  }
  if (!source.build) {
    throw new EvaluationError(preparationErrors.gitCommandSourceNeedsBuild());
  }
  const required = requireCommand(command, preparationErrors.gitBuildCommandRequired());
  return {
    lines: projectLines(source.build, required, `${UPLOAD_DIRECTORY}/project`),
    command: required,
  };
};

/** Lines for a source preparation staged as one file: an executable or a packed package. */
const stagedFileLines = (
  input: InstallPlanInput,
  kind: 'local' | 'download' | 'package',
  command: string | undefined,
): SourceLines => {
  if (!input.executable || !command) {
    throw new InvariantError('A file source requires its staged file and command.');
  }
  const lines =
    kind === 'package'
      ? packageLines(input.executable.path, command)
      : executableLines(command, `${UPLOAD_DIRECTORY}/candidate.bin`);
  return { lines, command };
};

const installSourceLines = (
  input: InstallPlanInput,
  source: EvalSource,
  command: string | undefined,
): SourceLines => {
  if (source.kind === 'marketplace') {
    throw new EvaluationError(preparationErrors.marketplaceOnlyPlugins());
  }
  if (source.kind === 'local' || source.kind === 'download' || source.kind === 'package') {
    return stagedFileLines(input, source.kind, command);
  }
  if (source.kind === 'git-repository') {
    return gitSourceLines(input, source, command);
  }
  return registryLines(source, command);
};

const interfaceCommand = (target: EvalConfig['interface']) =>
  target.kind === 'cli' || target.kind === 'mcp-stdio' ? target.command : undefined;

const sourceLines = (input: InstallPlanInput): SourceLines => {
  const { config } = input;
  const target = config.interface;
  if (target.kind === 'plugin' && input.project) {
    return { lines: pluginLines(config, input.project) };
  }
  if (target.kind === 'mcp-http' || !config.source) {
    if (input.project || input.executable) {
      throw new InvariantError(
        'A remote server or setup-only evaluation installs no staged files.',
      );
    }
    return { lines: [] };
  }
  if (target.kind === 'plugin') {
    throw new InvariantError('A plugin install requires its staged project folder.');
  }
  return installSourceLines(input, config.source, interfaceCommand(target));
};

/** The recorder wrap: keep the installed executable and put the recorder at its path. */
const recorderLines = (commands: readonly string[]) =>
  commands.map(
    (command) =>
      `candidate="$(command -v ${command})" && test -n "$candidate" && mv "$candidate" "$(dirname "$candidate")/.malm-real-${command}" && cp /opt/malm-cli-recorder.mjs "$candidate" && chmod 755 "$candidate"`,
  );

const setupLines = (config: EvalConfig) =>
  (config.setup ?? []).map((step) =>
    typeof step === 'string' ? step : `bash ${quote(`${SETUP_INPUTS_DIRECTORY}/${step.script}`)}`,
  );

/**
 * The install script every trial runs as root after the sandbox starts and before
 * the agent's timer: Malm's own source install, then the evaluation's setup
 * commands, then the CLI recorder wrap. It never reads a secret value: the setup
 * commands read them from the environment the trial provides.
 */
export const buildInstallPlan = (input: InstallPlanInput): InstallPlan => {
  const { lines, command } = sourceLines(input);
  const commands = recordedCommands(input.config, command);
  const uploads: InstallUpload[] = [];
  if (input.project) {
    uploads.push(projectUpload(input.project));
  }
  if (input.executable) {
    uploads.push(executableUpload(input.executable.path));
  }
  if (input.inputs) {
    uploads.push({ source: input.inputs, target: SETUP_INPUTS_DIRECTORY });
  }
  const setup = setupLines(input.config);
  const docker = dockerLines(input.config);
  if ([docker, lines, setup, commands].every((part) => part.length === 0)) {
    return {
      script: '',
      sha256: createHash('sha256').update('').digest('hex'),
      // The install check runs the script (if any) and records the result.
      checked: false,
      commands,
      uploads,
    };
  }
  const script = [
    '#!/bin/sh',
    'set -eu',
    'mkdir -p /logs/agent /opt/malm/candidate-bin',
    'chown malm:malm /logs/agent',
    ...docker,
    ...lines,
    ...(setup.length ? ['# eval.json setup', ...setup] : []),
    ...recorderLines(commands),
    // The agent runs as a normal user and has no need to read the install script or its uploads.
    `chmod -R go-rwx ${INSTALL_DIRECTORY}`,
    '',
  ].join('\n');
  return {
    script,
    sha256: createHash('sha256').update(script).digest('hex'),
    // The install check runs the script and records the result.
    checked: false,
    commands,
    uploads,
  };
};
