import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { providerPreparationSandboxSchema } from '@malm/eval-contracts';
import { isLocalSandbox } from '@malm/contracts';
import { readControllerSandboxSelection } from '../sandbox/selection.ts';
import {
  providerKeyPath,
  readSandboxCredentials,
  removeProviderKeyFile,
  requireDockerCapableProvider,
  writeProviderKeyFile,
} from '../sandbox/provider-profile.ts';
import { providerPreparationRecord } from '../reviewers/provider.ts';
import type { PreparationContext } from './context.ts';

/**
 * The sandbox a provider organization's preparation installs and checks in, or
 * undefined on local Docker. The provider key is written root-only for the helper;
 * the caller removes it once the child has exited.
 */
export const providerPreparation = async ({
  config,
  pool,
  action,
  directory,
  request,
}: PreparationContext) => {
  const scope = action.scope;
  const selection = await readControllerSandboxSelection(pool, scope.org_id);
  requireDockerCapableProvider(selection.provider, request.config);
  if (isLocalSandbox(selection.provider)) {
    return undefined;
  }
  const credentials = await readSandboxCredentials({
    config,
    pool,
    orgId: scope.org_id,
    selection,
  });
  const keyFile = providerKeyPath(directory);
  const sandbox = providerPreparationSandboxSchema.parse({
    provider: selection.provider,
    sandbox_timeout_sec: config.CONTROLLER_SANDBOX_TIMEOUT_SEC,
    labels: {
      'malm.io/org': scope.org_id,
      'malm.io/execution': scope.execution_id,
      'malm.io/purpose': 'preparation',
    },
    key_file: keyFile,
    session_id: randomUUID(),
    python: config.CONTROLLER_PYTHON,
  });
  await writeProviderKeyFile(directory, credentials);
  // A requeue after a controller crash finds and stops this sandbox by these labels.
  await writeFile(
    join(directory, providerPreparationRecord),
    JSON.stringify({ provider: sandbox.provider, labels: sandbox.labels, key_file: keyFile }),
    { mode: 0o600 },
  );
  return { sandbox, cleanup: () => removeProviderKeyFile(config, keyFile) };
};
