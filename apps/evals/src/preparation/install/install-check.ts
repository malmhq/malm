import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { EvalConfig, PreparedEvalRuntime } from '@malm/eval-contracts';
import { currentPreparationDocker } from '../docker/context.ts';
import { executePreparationDocker as execute } from '../docker/runner.ts';
import { PreparationPodError } from '../pod-mode.ts';
import { execFailureStreamsSchema } from './install-check.schema.ts';
import {
  INSTALL_DIRECTORY,
  INSTALL_SCRIPT_NAME,
  setupEnvironmentNames,
  type InstallPlan,
} from './install-plan.ts';

/** Stable code a failed install check reports with the sandbox log. */
export const INSTALL_CHECK_FAILED = 'PREPARATION_INSTALL_FAILED';

/**
 * The check runs the install as root in a bounded container, then runs the CLI
 * readiness probe as the trial user with no trial secret and no network. The
 * limits mirror the bounded local Docker trial profile.
 */
const CHECK_LIMITS = [
  '--cap-drop',
  'ALL',
  '--cap-add',
  'CHOWN',
  '--cap-add',
  'DAC_OVERRIDE',
  '--security-opt',
  'no-new-privileges:true',
  '--pids-limit',
  '512',
  '--memory',
  '2g',
  '--cpus',
  '2',
] as const;

const logTail = (value: string) => value.slice(-4000);

const streamText = (value: string | Buffer | undefined) =>
  typeof value === 'string' ? value : (value?.toString('utf8') ?? '');

const diagnostic = (error: unknown) => {
  if (error instanceof Error) {
    const streams = execFailureStreamsSchema.safeParse(error);
    const parts = streams.success
      ? [streamText(streams.data.stdout), streamText(streams.data.stderr)]
      : [];
    return logTail([...parts, error.message].filter(Boolean).join('\n'));
  }
  return 'No diagnostic was returned.';
};

/**
 * Stage each uploaded folder as a writable copy, so a source build runs in
 * scratch space exactly as the trial's upload does. A single file is mounted
 * read-only: no install path writes to it.
 */
const stageUploads = async (plan: InstallPlan, directory: string) => {
  const staging = join(directory, 'install-upload');
  const mounts: string[] = [];
  for (const [index, upload] of plan.uploads.entries()) {
    const source = join(staging, String(index));
    await cp(upload.source, source, { recursive: true });
    mounts.push('--volume', `${source}:${upload.target}`);
  }
  return mounts;
};

/** The network the check container joined, so the readiness probe can run offline. */
const containerNetwork = async (name: string) => {
  const inspected = await execute([
    'inspect',
    '--format',
    '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}',
    name,
  ]);
  return inspected.stdout.trim().split(/\s+/u)[0] || undefined;
};

/**
 * Run the install script once in a real sandbox from the runtime image: the same
 * script, uploads and setup commands every trial runs. A failure stops setup with
 * the install log instead of allowing trials that cannot install the interface.
 *
 * Pod-mode preparation hands its containers to Kubernetes, which refuses the
 * caller's environment values, so the check is recorded as not run there.
 */
const checkContainer = async (input: {
  plan: InstallPlan;
  runtime: PreparedEvalRuntime;
  config: EvalConfig;
  directory: string;
  environment: NodeJS.ProcessEnv;
  name: string;
}) => {
  const { plan, runtime, config, directory, name } = input;
  const envNames = setupEnvironmentNames(config);
  const readiness =
    config.interface.kind === 'cli' && config.interface.readiness_args
      ? [config.interface.command, ...config.interface.readiness_args]
      : undefined;
  const staging = join(directory, 'install');
  await execute([
    'create',
    '--name',
    name,
    '--platform',
    runtime.platform,
    '--user',
    '0',
    '--workdir',
    runtime.working_directory,
    ...CHECK_LIMITS,
    '--volume',
    `${staging}:${INSTALL_DIRECTORY}:ro`,
    ...(await stageUploads(plan, directory)),
    '--entrypoint',
    'sleep',
    runtime.image_id,
    'infinity',
  ]);
  await execute(['start', name]);
  const installed = await execute(
    [
      'exec',
      '--user',
      '0',
      ...envNames.flatMap((envName) => ['--env', envName]),
      name,
      'sh',
      `${INSTALL_DIRECTORY}/${INSTALL_SCRIPT_NAME}`,
    ],
    {
      env: {
        ...process.env,
        ...Object.fromEntries(
          envNames.map((envName) => [envName, input.environment[envName] ?? '']),
        ),
      },
      maxBuffer: 8 * 1024 ** 2,
    },
  );
  let log = `${installed.stdout}${installed.stderr}`;
  if (readiness) {
    log += await probeReadiness(name, readiness);
  }
  return log;
};

/**
 * Run the eval author's readiness probe as the agent would: as the trial user,
 * with no trial secret, and with the network already disconnected.
 */
const probeReadiness = async (name: string, readiness: string[]) => {
  const network = await containerNetwork(name);
  if (network) {
    await execute(['network', 'disconnect', network, name]).catch(() => undefined);
  }
  const probed = await execute(['exec', '--user', '1000', name, ...readiness], {
    maxBuffer: 8 * 1024 ** 2,
  });
  return `${probed.stdout}${probed.stderr}`;
};

/**
 * Run the install script once in a real sandbox from the runtime image: the same
 * script, uploads and setup commands every trial runs. A failure stops setup with
 * the install log instead of allowing trials that cannot install the interface.
 *
 * Pod-mode preparation hands its containers to Kubernetes, which refuses the
 * caller's environment values, so the check is recorded as not run there.
 */
export const checkInstallPlan = async (input: {
  config: EvalConfig;
  runtime: PreparedEvalRuntime;
  plan: InstallPlan;
  directory: string;
  environment: NodeJS.ProcessEnv;
}): Promise<{ checked: boolean }> => {
  const { plan, directory } = input;
  if (!plan.script.trim()) {
    return { checked: false };
  }
  const staging = join(directory, 'install');
  await mkdir(staging, { mode: 0o700 });
  await writeFile(join(staging, INSTALL_SCRIPT_NAME), plan.script, { mode: 0o600 });
  if (currentPreparationDocker()) {
    return { checked: false };
  }
  const name = `malm-install-check-${randomUUID()}`;
  try {
    const log = await checkContainer({ ...input, name });
    await writeFile(join(directory, 'install-check.log'), log, { mode: 0o600 });
    return { checked: true };
  } catch (error) {
    const log = diagnostic(error);
    await writeFile(join(directory, 'install-check.log'), log, { mode: 0o600 });
    throw new PreparationPodError(
      INSTALL_CHECK_FAILED,
      `Installing the interface failed in a sandbox. Check the source, the eval.json setup commands and network access, then retry setup. Install log: ${logTail(log)}`,
    );
  } finally {
    await execute(['rm', '--force', name]).catch(() => undefined);
  }
};
