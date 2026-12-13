import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { runBuildCommand } from '../runtime/run-build-command.ts';
import { ensureRuntimeImage } from '../runtime/build-image.ts';

import { executePreparationDocker as execute } from '../docker/runner.ts';

/**
 * Fetch a pinned public commit into a fresh checkout with no host Git config,
 * credentials or SSH agent. The same checkout serves the snapshot a trial
 * installs and the identity its commit records.
 */
export const fetchPublicGitCheckout = async (input: {
  url: string;
  revision: string;
  preparationDirectory: string;
}) => {
  // The runtime image carries git; preparation never touches the host's Git.
  const base = await ensureRuntimeImage(input.preparationDirectory);
  const checkout = join(input.preparationDirectory, 'checkout');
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
  if (revision.stdout.trim() !== input.revision) {
    throw new Error(
      'Fetched Git commit does not match source.revision. No candidate was prepared. Use the exact public commit ID and retry setup.',
    );
  }
  return checkout;
};
