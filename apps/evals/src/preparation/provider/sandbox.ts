import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseJson } from '@malm/contracts';
import type { ProviderPreparationSandbox } from '@malm/eval-contracts';
import { evaluationRuntimeFile } from '../../runtime-file.ts';
import { sandboxEnvironmentDefinition } from '../runtime/build-image.ts';
import {
  providerPreparationFailureSchema,
  providerPreparationReplySchema,
} from './sandbox.schema.ts';
import { execFailureStreamsSchema } from '../install/install-check.schema.ts';

const RESULT_LIMIT = 16 * 1024 ** 2;

/** The helper's process environment: never the controller's. */
const helperEnvironment = () => ({
  PATH: '/usr/local/bin:/usr/bin:/bin',
  HOME: '/tmp',
  PYTHONDONTWRITEBYTECODE: '1',
});

/** The reason the sealed helper printed as its last stderr line, else the raw failure. */
const failure = (error: unknown) => {
  const streams = execFailureStreamsSchema.safeParse(error);
  const stderr = streams.success ? String(streams.data.stderr ?? '').trim() : '';
  try {
    const reply = providerPreparationFailureSchema.parse(
      parseJson(stderr.split('\n').at(-1) ?? ''),
    );
    return new Error(reply.error);
  } catch {
    return error instanceof Error ? error : new Error('The provider preparation step failed.');
  }
};

/**
 * Run one step in a sandbox of the organization's provider, created from the runtime
 * definition every trial uses. The helper deletes its sandbox even when cancelled.
 */
export const runProviderPreparation = async (
  provider: ProviderPreparationSandbox,
  {
    docker = false,
    ...request
  }: { operation: 'fetch-git' | 'install-check'; directory: string; docker?: boolean } & Record<
    string,
    unknown
  >,
  signal?: AbortSignal,
) => {
  const definition = await sandboxEnvironmentDefinition({ docker });
  const started = promisify(execFile)(
    provider.python,
    [evaluationRuntimeFile('preparation/provider/sandbox.py')],
    {
      env: helperEnvironment(),
      maxBuffer: RESULT_LIMIT,
      ...(signal ? { signal } : {}),
    },
  );
  started.child.stdin?.on('error', () => {
    started.child.kill('SIGTERM');
  });
  started.child.stdin?.end(
    JSON.stringify({
      provider: {
        sandbox_timeout_sec: provider.sandbox_timeout_sec,
        labels: provider.labels,
      },
      sandbox_provider: provider.provider,
      key_file: provider.key_file,
      session_id: provider.session_id,
      dockerfile: definition.dockerfile,
      scripts: definition.scripts,
      readiness: definition.readiness,
      recorder: definition.recorder.toString('utf8'),
      ...request,
    }),
  );
  try {
    return providerPreparationReplySchema.parse(parseJson((await started).stdout.trim()));
  } catch (error) {
    throw failure(error);
  }
};
