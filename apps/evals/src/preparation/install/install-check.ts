import { InvariantError, redactKnownValues } from '@malm/contracts';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  EvalConfig,
  PreparedEvalRuntime,
  ProviderPreparationSandbox,
} from '@malm/eval-contracts';
import { resolveEvaluationEnvironment } from '../../credentials.ts';
import { currentPreparationDocker } from '../docker/context.ts';
import { executePreparationDocker as execute } from '../docker/runner.ts';
import { PreparationPodError } from '../pod-mode.ts';
import { runProviderPreparation } from '../provider/sandbox.ts';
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
  // The staging mount can keep the host user's ownership, and the script chmods it.
  '--cap-add',
  'FOWNER',
  '--security-opt',
  'no-new-privileges:true',
  '--pids-limit',
  '512',
  '--memory',
  '2g',
  '--cpus',
  '2',
] as const;

// The controller drops a child reply whose whole message is over 4096 characters.
const LOG_LIMIT = 3800;
const MAX_OUTPUT = 8 * 1024 ** 2;

const logTail = (value: string) => value.slice(-LOG_LIMIT);

const streamText = (value: string | Buffer | undefined) =>
  typeof value === 'string' ? value : (value?.toString('utf8') ?? '');

/** Keep the selected trial secret values out of the log the caller carries. */
const redactValues = (text: string, secrets: Iterable<string>) =>
  redactKnownValues(
    text,
    [...secrets].filter((value) => value.length >= 4),
    '[redacted]',
  );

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
 * Copy every upload into the staging directory at the path the install plan
 * expects, exactly as the trial's own upload lands in writable container
 * storage. A source build compiles in that copy; the prepared files on the host
 * never change, and the staging directory is the only mount.
 */
const stageUploads = async (plan: InstallPlan, staging: string) => {
  for (const upload of plan.uploads) {
    if (!upload.target.startsWith(`${INSTALL_DIRECTORY}/`)) {
      throw new InvariantError(`A prepared upload must stay inside ${INSTALL_DIRECTORY}.`);
    }
    const target = join(staging, upload.target.slice(INSTALL_DIRECTORY.length + 1));
    await cp(upload.source, target, { recursive: true });
  }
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
 * Run the eval author's readiness probe as the agent would: as the trial user,
 * with no trial secret, and with the network disconnected. A probe that cannot
 * be made offline fails the check rather than running with network access.
 */
const probeReadiness = async (name: string, readiness: string[]) => {
  const network = await containerNetwork(name);
  if (network) {
    await execute(['network', 'disconnect', network, name]);
  }
  const probed = await execute(['exec', '--user', '1000', name, ...readiness], {
    maxBuffer: MAX_OUTPUT,
  });
  return `${probed.stdout}${probed.stderr}`;
};

const readinessCommand = (config: EvalConfig) =>
  config.interface.kind === 'cli' && config.interface.readiness_args
    ? [config.interface.command, ...config.interface.readiness_args]
    : undefined;

/**
 * The container the check drives: the install as root with the trial secrets,
 * then the readiness probe as the agent.
 */
const checkContainer = async (input: {
  plan: InstallPlan;
  runtime: PreparedEvalRuntime;
  config: EvalConfig;
  directory: string;
  name: string;
  envNames: string[];
  values: Record<string, string>;
}) => {
  const { plan, runtime, config, directory, name, envNames, values } = input;
  const readiness = readinessCommand(config);
  const staging = join(directory, 'install');
  await stageUploads(plan, staging);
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
    `${staging}:${INSTALL_DIRECTORY}`,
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
    { env: { ...process.env, ...values }, maxBuffer: MAX_OUTPUT },
  );
  let log = `${installed.stdout}${installed.stderr}`;
  if (readiness) {
    log += await probeReadiness(name, readiness);
  }
  return redactValues(log, Object.values(values));
};

/** The same install and probe in a sandbox of the organization's provider. */
const checkInProviderSandbox = async (input: {
  config: EvalConfig;
  plan: InstallPlan;
  directory: string;
  provider: ProviderPreparationSandbox;
  signal?: AbortSignal | undefined;
  values: Record<string, string>;
}) => {
  const { plan, directory, config, provider, values } = input;
  const reply = await runProviderPreparation(
    provider,
    {
      operation: 'install-check',
      docker: config.environment?.docker === true,
      directory,
      script: join(directory, 'install', INSTALL_SCRIPT_NAME),
      uploads: plan.uploads,
      env: values,
      probe: readinessCommand(config) ?? null,
    },
    input.signal,
  );
  return redactValues(reply.log ?? '', Object.values(values));
};

/**
 * Run the install script once in a real sandbox from the runtime image: the same
 * script, uploads and setup commands every trial runs. A failure stops setup with
 * the install log instead of allowing trials that cannot install the interface.
 *
 * Preparation that runs inside a container of its own records the check as not run.
 */
export const checkInstallPlan = async (input: {
  config: EvalConfig;
  runtime: PreparedEvalRuntime;
  plan: InstallPlan;
  directory: string;
  environment: NodeJS.ProcessEnv;
  /** Set for a provider organization: the check runs in its sandbox, never on local Docker. */
  provider?: ProviderPreparationSandbox | undefined;
  signal?: AbortSignal | undefined;
}): Promise<{ checked: boolean }> => {
  const { plan, directory } = input;
  if (!plan.script.trim()) {
    return { checked: false };
  }
  const staging = join(directory, 'install');
  await mkdir(join(staging, 'upload'), { recursive: true, mode: 0o700 });
  await writeFile(join(staging, INSTALL_SCRIPT_NAME), plan.script, { mode: 0o600 });
  if (currentPreparationDocker()) {
    return { checked: false };
  }
  const envNames = setupEnvironmentNames(input.config);
  const values =
    envNames.length > 0
      ? resolveEvaluationEnvironment(input.config, envNames, input.environment)
      : {};
  const name = `malm-install-check-${randomUUID()}`;
  try {
    const log = input.provider
      ? await checkInProviderSandbox({ ...input, provider: input.provider, values })
      : await checkContainer({ ...input, name, envNames, values });
    await writeFile(join(directory, 'install-check.log'), log, { mode: 0o600 });
    return { checked: true };
  } catch (error) {
    const log = redactValues(diagnostic(error), Object.values(values));
    await writeFile(join(directory, 'install-check.log'), log, { mode: 0o600 });
    throw new PreparationPodError(
      INSTALL_CHECK_FAILED,
      `Installing the interface failed in a sandbox. Check the source, the eval.json setup commands and network access, then retry setup. Install log: ${logTail(log)}`,
    );
  } finally {
    if (!input.provider) {
      await execute(['rm', '--force', name]).catch(() => undefined);
    }
  }
};
