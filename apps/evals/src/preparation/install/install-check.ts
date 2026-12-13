import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EvalConfig, PreparedEvalRuntime } from '@malm/eval-contracts';
import { currentPreparationDocker } from '../docker/context.ts';
import { executePreparationDocker as execute } from '../docker/runner.ts';
import { PreparationPodError } from '../pod-mode.ts';
import { execFailureStreamsSchema } from './install-check.schema.ts';
import { INSTALL_DIRECTORY, INSTALL_SCRIPT_NAME, type InstallPlan } from './install-plan.ts';

/** Stable code a failed install check reports with the sandbox log. */
export const INSTALL_CHECK_FAILED = 'PREPARATION_INSTALL_FAILED';

const logTail = (value: string) => value.slice(-4000);

const diagnostic = (error: unknown) => {
  if (error instanceof Error) {
    const streams = execFailureStreamsSchema.safeParse(error);
    const parts = streams.success ? [streams.data.stdout ?? '', streams.data.stderr ?? ''] : [];
    return logTail([...parts, error.message].filter(Boolean).join('\n'));
  }
  return 'No diagnostic was returned.';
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
}): Promise<{ checked: boolean; log: string }> => {
  const { plan, runtime, config, directory } = input;
  if (!plan.script.trim()) {
    return { checked: false, log: '' };
  }
  const staging = join(directory, 'install');
  await mkdir(staging, { mode: 0o700 });
  await writeFile(join(staging, INSTALL_SCRIPT_NAME), plan.script, { mode: 0o600 });
  if (currentPreparationDocker()) {
    return { checked: false, log: '' };
  }
  const names = Object.keys(config.env ?? {});
  const readiness =
    config.interface.kind === 'cli' && config.interface.readiness_args
      ? ` && ${[config.interface.command, ...config.interface.readiness_args].join(' ')}`
      : '';
  const args = [
    'run',
    '--rm',
    '--platform',
    runtime.platform,
    '--user',
    '0',
    '--workdir',
    runtime.working_directory,
    ...names.flatMap((name) => ['--env', name]),
    ...plan.uploads.flatMap((upload) => ['--volume', `${upload.source}:${upload.target}:ro`]),
    '--volume',
    `${staging}:${INSTALL_DIRECTORY}:ro`,
    '--entrypoint',
    'sh',
    runtime.image_id,
    '-c',
    `sh ${INSTALL_DIRECTORY}/${INSTALL_SCRIPT_NAME}${readiness}`,
  ];
  try {
    const result = await execute(args, {
      env: {
        ...process.env,
        ...Object.fromEntries(names.map((name) => [name, input.environment[name] ?? ''])),
      },
      maxBuffer: 8 * 1024 ** 2,
    });
    const log = `${result.stdout}${result.stderr}`;
    await writeFile(join(directory, 'install-check.log'), log, { mode: 0o600 });
    return { checked: true, log: logTail(log) };
  } catch (error) {
    const log = diagnostic(error);
    await writeFile(join(directory, 'install-check.log'), log, { mode: 0o600 });
    throw new PreparationPodError(
      INSTALL_CHECK_FAILED,
      `Installing the interface failed in a sandbox. Check the source, the eval.json setup commands and network access, then retry setup. Install log: ${log}`,
    );
  }
};
