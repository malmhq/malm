import type { EvalConfig, PreparedEvalCandidate } from '@malm/eval-contracts';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  INSTALL_DIRECTORY,
  INSTALL_SCRIPT_NAME,
  setupEnvironmentNames,
  UPLOAD_DIRECTORY,
} from '../../preparation/install/install-plan.ts';
import { quote } from '../../preparation/install/shell-quote.ts';

/**
 * SlashInfra snapshots the task's environment, so an install that reads no trial
 * secret runs once there. `environment.docker` needs its daemon running, which a
 * snapshot does not keep.
 */
export const cachesInstall = ({
  config,
  candidate,
  provider,
}: {
  config: EvalConfig;
  candidate: PreparedEvalCandidate;
  provider?: { provider: string } | undefined;
}): boolean =>
  provider?.provider === 'slashinfra' &&
  candidate.install !== undefined &&
  !config.environment?.docker &&
  setupEnvironmentNames(config).length === 0;

/**
 * The candidate install as Dockerfile lines, with its files in the environment
 * folder, owned as a trial's own upload leaves them. The SlashInfra driver knows
 * the comment, the folder and the first and last RUN.
 */
export const addInstall = async (
  environment: string,
  install: NonNullable<PreparedEvalCandidate['install']>,
) => {
  // Its own folder: the driver leaves it out when it names the shared runtime snapshot.
  const files = 'malm-install';
  await mkdir(join(environment, files), { recursive: true, mode: 0o700 });
  await writeFile(join(environment, files, INSTALL_SCRIPT_NAME), install.script, { mode: 0o600 });
  const script = `${INSTALL_DIRECTORY}/${INSTALL_SCRIPT_NAME}`;
  const copies = [`COPY ${files}/${INSTALL_SCRIPT_NAME} ${script}`];
  for (const [index, upload] of install.uploads.entries()) {
    const name = `${files}/upload-${String(index)}`;
    await cp(upload.source, join(environment, name), {
      recursive: true,
      verbatimSymlinks: true,
      preserveTimestamps: true,
    });
    copies.push(`COPY ${name} ${quote(upload.target)}`);
  }
  const owned = [script, ...install.uploads.map((upload) => quote(upload.target))];
  return [
    '# candidate install',
    'USER root',
    `RUN mkdir -p ${UPLOAD_DIRECTORY}`,
    ...copies,
    `RUN chown -R malm: ${owned.join(' ')}`,
    `RUN sh ${script} 2>&1`,
    'USER malm',
    '',
  ].join('\n');
};
