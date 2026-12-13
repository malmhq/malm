import type { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { dockerBytesSchema, dockerTextSchema } from './context.schema.ts';
import { containerExecutionSchema } from './containers/containers.schema.ts';
import type { ContainerExecution } from './containers/containers.schema.ts';
import { runLocalBuildCommand } from '../runtime/local-build-command.ts';

const execute = promisify(execFile);

export function executePreparationDocker(
  args: readonly string[],
  options: ContainerExecution & { encoding: 'buffer' },
): Promise<z.infer<typeof dockerBytesSchema>>;
export function executePreparationDocker(
  args: readonly string[],
  options?: ContainerExecution & { encoding?: 'utf8' },
): Promise<z.infer<typeof dockerTextSchema>>;
export async function executePreparationDocker(
  args: readonly string[],
  input: ContainerExecution = {},
): Promise<z.infer<typeof dockerBytesSchema> | z.infer<typeof dockerTextSchema>> {
  const options = containerExecutionSchema.parse(input);
  // Preparation runs docker on this machine, inside the caller's own context.
  let local: z.infer<typeof dockerBytesSchema>;
  if (options.logPath) {
    await runLocalBuildCommand('docker', [...args], options.logPath);
    local = { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
  } else {
    local = await execute('docker', [...args], {
      encoding: 'buffer',
      ...(options.env ? { env: options.env } : {}),
      ...(options.maxBuffer ? { maxBuffer: options.maxBuffer } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  }
  return options.encoding === 'buffer'
    ? local
    : { stdout: local.stdout.toString('utf8'), stderr: local.stderr.toString('utf8') };
}
