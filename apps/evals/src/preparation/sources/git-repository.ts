import { EvaluationError } from '../../execution/errors.ts';
import { sourceErrors } from '../source-errors.ts';
import { mkdir, readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import { harborSkippedEntriesSchema } from '../../evidence/harbor/schemas/artifact-manifest.schema.ts';
import { runBuildCommand } from '../runtime/run-build-command.ts';
import { ensureRuntimeImage } from '../runtime/build-image.ts';

import { executePreparationDocker as execute } from '../docker/runner.ts';
import { runProviderPreparation } from '../provider/sandbox.ts';
import type { ProviderPreparationSandbox } from '@malm/eval-contracts';

const verifiedCheckout = (checkout: string, fetched: string | undefined, expected: string) => {
  if (fetched !== expected) {
    throw new EvaluationError(sourceErrors.gitFetchedRevisionMismatch());
  }
  return checkout;
};

/**
 * A provider download leaves out symlinks and lists them beside the copy. Put a dead link
 * back for each, so the snapshot refuses the ones it selects, as for a local checkout.
 */
const restoreSkippedLinks = async (checkout: string) => {
  const listed = await readFile(`${checkout}.skipped.json`, 'utf8').catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') {
      return '[]';
    }
    throw error;
  });
  for (const path of harborSkippedEntriesSchema.parse(parseJson(listed))) {
    if (path.split('/').includes('..')) {
      throw new EvaluationError(sourceErrors.gitCheckoutOutside(path));
    }
    await symlink('/dev/null', join(checkout, path));
  }
};

/**
 * Fetch a pinned public commit into a fresh checkout with no host Git config,
 * credentials or SSH agent. The same checkout serves the snapshot a trial
 * installs and the identity its commit records.
 */
export const fetchPublicGitCheckout = async (input: {
  url: string;
  revision: string;
  preparationDirectory: string;
  provider?: ProviderPreparationSandbox | undefined;
  signal?: AbortSignal | undefined;
}) => {
  const checkout = join(input.preparationDirectory, 'checkout');
  if (input.provider) {
    // The provider's sandbox carries git; nothing runs on the local Docker daemon.
    const fetched = await runProviderPreparation(
      input.provider,
      {
        operation: 'fetch-git',
        directory: input.preparationDirectory,
        url: input.url,
        revision: input.revision,
      },
      input.signal,
    );
    await restoreSkippedLinks(checkout);
    return verifiedCheckout(checkout, fetched.revision, input.revision);
  }
  // The runtime image carries git; preparation never touches the host's Git.
  const base = await ensureRuntimeImage(input.preparationDirectory);
  await mkdir(checkout, { mode: 0o700 });
  const args = [
    'run',
    '--rm',
    '--user',
    '0',
    '--env',
    'HOME=/tmp',
    '--env',
    'GIT_CONFIG_NOSYSTEM=1',
    '--env',
    'GIT_TERMINAL_PROMPT=0',
    '--env',
    'GIT_LFS_SKIP_SMUDGE=1',
    '--volume',
    `${checkout}:/checkout`,
    '--workdir',
    '/checkout',
    '--entrypoint',
    'sh',
    base.image_id,
  ];
  await runBuildCommand(
    'docker',
    [
      ...args,
      '-eu',
      '-c',
      'git init .; git -c protocol.file.allow=never -c protocol.ext.allow=never fetch --depth=1 "$1" "$2"; git -c advice.detachedHead=false checkout --detach FETCH_HEAD',
      'fetch-project',
      input.url,
      input.revision,
    ],
    join(input.preparationDirectory, 'git-fetch.log'),
  );
  const revision = await execute([...args, '-c', 'git rev-parse HEAD']);
  return verifiedCheckout(checkout, revision.stdout.trim(), input.revision);
};
