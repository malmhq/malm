import { EvaluationError } from '../../execution/errors.ts';
import { preparationErrors } from '../errors.ts';
import { executableName, type EvalSource } from '@malm/eval-contracts';
import { quote } from './shell-quote.ts';

type GitBuild = NonNullable<Extract<EvalSource, { kind: 'git-repository' }>['build']>;

const assertBuildExecutable = (build: { executable: string }, command: string) => {
  if (build.executable !== command) {
    throw new EvaluationError(preparationErrors.buildExecutableMismatch());
  }
};

const nodeBuildLines = (build: Extract<GitBuild, { kind: 'node' }>, project: string) => {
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
};

const pythonBuildLines = (project: string, executable: string) => [
  'python3 -m venv /opt/malm/candidate-python',
  `/opt/malm/candidate-python/bin/python -m pip --isolated install --index-url https://pypi.org/simple ${project}`,
  'chmod -R a+rX /opt/malm/candidate-python',
  `ln -sf /opt/malm/candidate-python/bin/${executable} /usr/local/bin/${executable}`,
];

const commandBuildLines = (
  build: Exclude<GitBuild, { kind: 'node' | 'python' }>,
  project: string,
  executable: string,
) => [
  `cd ${project}`,
  ...build.commands.map(
    ({ command: executableCommand, args }) =>
      `${quote(executableCommand)}${args.length ? ` ${args.map(quote).join(' ')}` : ''}`,
  ),
  `test -f ${quote(build.output)}`,
  `install -m 0555 ${project}/${quote(build.output)} /opt/malm/candidate-bin/${executable}`,
  `ln -sf /opt/malm/candidate-bin/${executable} /usr/local/bin/${executable}`,
];

export const projectLines = (build: GitBuild, command: string, project: string) => {
  const executable = executableName.parse(command);
  if (build.kind === 'node') {
    return nodeBuildLines(build, project);
  }
  assertBuildExecutable(build, command);
  return build.kind === 'python'
    ? pythonBuildLines(project, executable)
    : commandBuildLines(build, project, executable);
};
