import { createHash } from 'node:crypto';
import {
  evalAgentCredentialEnv,
  executableName,
  type EvalConfig,
  type EvalSource,
  type PreparedInstall,
  type PluginFormat,
} from '@malm/eval-contracts';
import { npmIsolationFlags } from './npm-isolation.ts';

/** Where the sandbox keeps the install script and the uploaded files. */
export const INSTALL_DIRECTORY = '/opt/malm/install';
export const UPLOAD_DIRECTORY = `${INSTALL_DIRECTORY}/upload`;
/** The file the sandbox executes; every trial runs it as root before the agent starts. */
export const INSTALL_SCRIPT_NAME = 'install.sh';

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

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
  const excluded = new Set([
    ...config.agents.map(evalAgentCredentialEnv),
    ...excludedHostVariables,
  ]);
  return Object.entries(config.env ?? {})
    .filter(
      ([name, value]) => !excluded.has(name) && !('kind' in value && excluded.has(value.from_env)),
    )
    .map(([name]) => name);
};

/** Commands the recorder wraps once every setup step has finished. */ export const recordedCommands =
  (config: Pick<EvalConfig, 'interface'>, command?: string): string[] => {
    const commands =
      config.interface.kind === 'cli'
        ? [command ?? config.interface.command]
        : config.interface.kind === 'plugin'
          ? (config.interface.commands ?? [])
          : [];
    for (const entry of commands) {
      executableName.parse(entry);
    }
    if (new Set(commands).size !== commands.length) {
      throw new Error('CLI recorder commands must be unique.');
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
};

const projectUpload = (project: StagedProject): InstallUpload => ({
  source: project.path,
  target: `${UPLOAD_DIRECTORY}/project`,
});

const executableUpload = (path: string): InstallUpload => ({
  source: path,
  target: `${UPLOAD_DIRECTORY}/candidate.bin`,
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

const npmLines = (source: Extract<EvalSource, { kind: 'npm' }>) => [
  `npm install --global --foreground-scripts --no-audit --no-fund ${npmIsolationFlags(source.package).map(quote).join(' ')} ${quote(`${source.package}@${source.version}`)}`,
];

const pypiLines = (source: Extract<EvalSource, { kind: 'pypi' }>, command: string) => [
  'python3 -m venv /opt/malm/candidate-python',
  `/opt/malm/candidate-python/bin/python -m pip --isolated install --index-url https://pypi.org/simple --only-binary=:all: --no-cache-dir --disable-pip-version-check ${quote(`${source.package}==${source.version}`)}`,
  `chmod -R a+rX /opt/malm/candidate-python`,
  `ln -sf /opt/malm/candidate-python/bin/${executableName.parse(command)} /usr/local/bin/${executableName.parse(command)}`,
];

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

const projectLines = (
  build: NonNullable<Extract<EvalSource, { kind: 'git-repository' }>['build']>,
  command: string,
) => {
  const project = `${UPLOAD_DIRECTORY}/project`;
  const executable = executableName.parse(command);
  if (build.kind === 'node') {
    const manager = build.package_manager;
    const packageManager =
      manager === 'pnpm' ? ['npm install --global --ignore-scripts pnpm@11.21.0'] : [];
    return [
      `cd ${project}`,
      ...packageManager,
      `test -f ${manager === 'npm' ? 'package-lock.json' : 'pnpm-lock.yaml'}`,
      manager === 'npm' ? 'npm ci --no-audit --no-fund' : 'pnpm install --frozen-lockfile',
      ...(build.script
        ? [manager === 'npm' ? `npm run ${quote(build.script)}` : `pnpm run ${quote(build.script)}`]
        : []),
      'mkdir -p /opt/malm/package',
      'npm pack --ignore-scripts --pack-destination /opt/malm/package',
      'npm install --global --foreground-scripts --no-audit --no-fund /opt/malm/package/*.tgz',
    ];
  }
  if (build.kind === 'python') {
    if (build.executable !== command) {
      throw new Error(
        'source.build.executable must match the configured CLI or stdio MCP command.',
      );
    }
    return [
      'python3 -m venv /opt/malm/candidate-python',
      `/opt/malm/candidate-python/bin/python -m pip --isolated install --index-url https://pypi.org/simple ${project}`,
      'chmod -R a+rX /opt/malm/candidate-python',
      `ln -sf /opt/malm/candidate-python/bin/${executable} /usr/local/bin/${executable}`,
    ];
  }
  if (build.executable !== command) {
    throw new Error('source.build.executable must match the configured CLI or stdio MCP command.');
  }
  return [
    `cd ${project}`,
    ...build.commands.map(
      ({ command: executableCommand, args }) =>
        `${quote(executableCommand)}${args.length ? ` ${args.map(quote).join(' ')}` : ''}`,
    ),
    `test -f ${quote(build.output)}`,
    `install -m 0555 ${project}/${quote(build.output)} /opt/malm/candidate-bin/${executable}`,
    `ln -sf /opt/malm/candidate-bin/${executable} /usr/local/bin/${executable}`,
  ];
};

const sourceLines = (input: InstallPlanInput): { lines: string[]; command?: string } => {
  const { config } = input;
  const target = config.interface;
  const command =
    target.kind === 'cli'
      ? target.command
      : target.kind === 'mcp-stdio'
        ? target.command
        : undefined;
  if (target.kind === 'plugin' && input.project) {
    return { lines: pluginLines(config, input.project) };
  }
  if (target.kind === 'mcp-http' || !config.source) {
    if (input.project || input.executable) {
      throw new Error('A remote server or setup-only evaluation installs no staged files.');
    }
    return { lines: [] };
  }
  if (target.kind === 'plugin') {
    throw new Error('A plugin install requires its staged project folder.');
  }
  const { source } = config;
  switch (source.kind) {
    case 'npm':
      return { lines: npmLines(source), command: command ?? '' };
    case 'pypi':
      if (!command) {
        throw new Error('Python package installation requires a CLI or stdio MCP command.');
      }
      return { lines: pypiLines(source, command), command };
    case 'go':
      if (!command) {
        throw new Error('Go package installation requires a CLI or stdio MCP command.');
      }
      return { lines: goLines(source), command };
    case 'cargo':
      if (!command) {
        throw new Error('Rust crate installation requires a CLI or stdio MCP command.');
      }
      return { lines: cargoLines(source, command), command };
    case 'local':
    case 'download':
      if (!input.executable || !command) {
        throw new Error('A local or downloaded source requires its staged executable and command.');
      }
      return {
        lines: executableLines(command, `${UPLOAD_DIRECTORY}/candidate.bin`),
        command,
      };
    case 'git-repository': {
      if (!input.project) {
        throw new Error('A Git project must be staged before installation.');
      }
      if (source.build) {
        if (!command) {
          throw new Error('A Git build requires a CLI or stdio MCP command.');
        }
        return { lines: projectLines(source.build, command), command };
      }
      throw new Error('A Git command source requires source.build; a plugin loads packaged files.');
    }
    case 'marketplace':
      throw new Error('A marketplace source only loads plugins.');
  }
};

/** The recorder wrap: keep the installed executable and put the recorder at its path. */
const recorderLines = (commands: readonly string[]) =>
  commands.map(
    (command) =>
      `candidate="$(command -v ${command})" && test -n "$candidate" && mv "$candidate" "$(dirname "$candidate")/.malm-real-${command}" && cp /opt/malm-cli-recorder.mjs "$candidate" && chmod 755 "$candidate"`,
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
  const setup = input.config.setup ?? [];
  if (!lines.length && !setup.length && !commands.length) {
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
    // An existing empty cli-invocations directory means the recorder ran and saw zero commands; an absent one is a setup fault.
    `mkdir -p /logs/agent${commands.length ? '/cli-invocations' : ''} /opt/malm/candidate-bin`,
    'chown -R malm:malm /logs/agent',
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
