import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isJsonObject, parseJson, tryParseJson, type JsonValue } from '@malm/contracts';
import type { z } from 'zod';

import { CliError, cliErrors, type ErrorDetails } from '../errors.ts';
import { isWindows, npmCommand } from '@malm/os-compat';
import { join } from 'node:path';
import { packageIdentity } from './skill-lifecycle.ts';
import { findWorkspaceRoot } from '../workspace/workspace.ts';
import { statusEnvelopeSchema, updatedCliErrorSchema } from './skill-update.schema.ts';
import type { updateResultSchema } from './skill-update.schema.ts';
import type { LifecycleResult } from './skill-lifecycle.ts';

const execute = promisify(execFile);

export type UpdateResult = z.infer<typeof updateResultSchema>;

const parseStatusEnvelope = (output: string): LifecycleResult => {
  let value: JsonValue;
  try {
    value = parseJson(output.trim());
  } catch {
    throw cliErrors.updateFailed('updated_cli');
  }
  const result = statusEnvelopeSchema.safeParse(value);
  if (!result.success) {
    throw cliErrors.updateFailed('updated_cli');
  }
  return { ready: result.data.data.skills_ready, skills: result.data.data.skills };
};

const asProcessError = (error: Error | JsonValue): object | undefined => {
  if (error instanceof Error) {
    return error;
  }
  return isJsonObject(error) ? error : undefined;
};

const processOutput = (processError: object): string | undefined => {
  if ('stdout' in processError && typeof processError['stdout'] === 'string') {
    return processError['stdout'];
  }
  if ('stderr' in processError && typeof processError['stderr'] === 'string') {
    return processError['stderr'];
  }
  return undefined;
};

const readUpdatedCliError = (output: string) => {
  const value = tryParseJson(output.trim());
  return value === undefined ? undefined : updatedCliErrorSchema.safeParse(value);
};

const parseUpdatedCliError = (
  error: Error | JsonValue,
  previousVersion: string,
  version: string,
): CliError => {
  const processError = asProcessError(error);
  const output = processError === undefined ? undefined : processOutput(processError);
  const result = output === undefined ? undefined : readUpdatedCliError(output);
  if (!result?.success) {
    return cliErrors.updateFailed('updated_cli');
  }
  const value = result.data.error;
  const sourceDetails = value.details ?? {};
  const details: ErrorDetails = {
    ...sourceDetails,
    cli_version: version,
    skill_version: previousVersion,
  };
  return new CliError(
    {
      code: value['code'],
      message: value['message'],
      hint:
        typeof value['hint'] === 'string'
          ? value['hint']
          : 'The package was updated. Run malm eval setup to repair the Skill installation.',
      details,
    },
    'external',
  );
};

const runUpdatedCli = async (packageRoot: string, args: string[]): Promise<string> => {
  const invocation: [string, string[]] = isWindows
    ? [process.execPath, [join(packageRoot, 'dist/index.js'), ...args]]
    : ['malm', args];
  const result = await execute(...invocation, {
    encoding: 'utf8',
  });
  return result.stdout;
};

const installLatest = async (name: string, cwd: string): Promise<void> => {
  try {
    await execute(...npmCommand(['install', '--global', `${name}@latest`]), {
      encoding: 'utf8',
      cwd,
    });
  } catch {
    throw cliErrors.updateFailed('package_update');
  }
};

const readUpdatedVersion = async (packageRoot: string): Promise<string> => {
  let version: string;
  try {
    version = (await runUpdatedCli(packageRoot, ['--version'])).trim();
  } catch {
    throw cliErrors.updateFailed('updated_cli');
  }
  if (!version) {
    throw cliErrors.updateFailed('updated_cli');
  }
  return version;
};

export const updateCli = async (input: {
  packageRoot: string;
  projectDir?: string;
}): Promise<UpdateResult> => {
  const previous = await packageIdentity(input.packageRoot);
  const projectDir = await findWorkspaceRoot(input.projectDir);
  if (projectDir === undefined) {
    throw cliErrors.invalidArguments('Run update from an Malm workspace or pass --project-dir');
  }
  await installLatest(previous.name, projectDir);
  const version = await readUpdatedVersion(input.packageRoot);

  try {
    const lifecycle = parseStatusEnvelope(
      await runUpdatedCli(input.packageRoot, ['--json', 'status', '--project-dir', projectDir]),
    );
    if (!lifecycle.ready) {
      throw cliErrors.updateFailed('updated_cli');
    }
    return {
      previous_version: previous.version,
      version,
      ...lifecycle,
    };
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    throw parseUpdatedCliError(
      error instanceof Error ? error : String(error),
      previous.version,
      version,
    );
  }
};
