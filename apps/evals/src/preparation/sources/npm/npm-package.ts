import { EvaluationError } from '../../../execution/errors.ts';
import { sourceErrors } from '../../source-errors.ts';
import { InvariantError, parseJson, tryParseJson } from '@malm/contracts';
import { execFile } from 'node:child_process';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFailureStreamsSchema } from '../../install/install-check.schema.ts';
import { npmFailureSchema, packResultSchema } from './npm-package.schema.ts';
import type { EvalConfig } from '@malm/eval-contracts';
import { errorCode, isWindows, npmCommand } from '@malm/os-compat';

const execute = promisify(execFile);

/** npm's own summary, or that npm itself is missing. */
const npmFailure = (error: unknown) => {
  if (errorCode(error) === 'ENOENT') {
    return 'npm is not installed where Malm prepares the eval.';
  }
  const streams = execFailureStreamsSchema.safeParse(error).data;
  const reply = npmFailureSchema.safeParse(tryParseJson(String(streams?.stdout ?? '')));
  return reply.success ? reply.data.error.summary : 'npm gave no reason.';
};

/** Download a public npm package's exact published tarball into `candidate.tgz`. */
export const packNpmPackage = async (input: {
  preparationDirectory: string;
  config: EvalConfig;
}) => {
  if (input.config.source?.kind !== 'npm') {
    throw new InvariantError('Expected an npm registry source.');
  }
  const source = input.config.source;
  let output: string;
  try {
    const result = await execute(
      ...npmCommand([
        'pack',
        `${source.package}@${source.version}`,
        '--json',
        '--ignore-scripts',
        '--registry=https://registry.npmjs.org',
        `--userconfig=${isWindows ? 'NUL' : '/dev/null'}`,
        `--globalconfig=${join(input.preparationDirectory, 'global.npmrc')}`,
        ...(source.package.startsWith('@')
          ? [
              `--${source.package.slice(0, source.package.indexOf('/'))}:registry=https://registry.npmjs.org`,
            ]
          : []),
        '--pack-destination',
        input.preparationDirectory,
      ]),
      { cwd: input.preparationDirectory },
    );
    output = result.stdout;
  } catch (error) {
    throw new EvaluationError(
      sourceErrors.npmDownloadFailed(source.package, source.version, npmFailure(error)),
    );
  }
  let filename: string;
  try {
    filename = packResultSchema.parse(parseJson(output))[0].filename;
  } catch {
    throw new EvaluationError(sourceErrors.npmPackInvalid());
  }
  await rename(
    join(input.preparationDirectory, filename),
    join(input.preparationDirectory, 'candidate.tgz'),
  );
};
