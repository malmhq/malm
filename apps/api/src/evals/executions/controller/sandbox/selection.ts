import type { Database } from '../../../../database/connection.ts';
import { readSandboxSelection } from '../../../../sandboxes/service.ts';
import type { SandboxSelection } from '@malm/contracts';
import { scopeControllerSecrets } from '../credential-gates.ts';
import { sandboxProviderProfile } from './provider-profile.ts';

/**
 * The organization's sandbox choice under the controller's own tenant scope. The
 * table's controller policy reads `malm.org_id`, which this transaction sets first.
 */
export const readControllerSandboxSelection = (
  pool: Database,
  orgId: string,
): Promise<SandboxSelection> =>
  pool.transaction(async (client) => {
    await scopeControllerSecrets(client, orgId);
    return readSandboxSelection(client, orgId);
  });

/** Where a saved review or an analysis runs: this controller's own container. */
export type ControllerSandboxMode = 'local';

/**
 * Where a saved review or an analysis runs and, for a provider, which one. A provider
 * review is still a controller-local child; the child drives the sandbox of the
 * organization's provider instead of the local Docker daemon.
 */
export type ControllerSandboxRoute = {
  mode: ControllerSandboxMode;
  /** The hosted provider a review or analysis runs in; null for local Docker. */
  provider: string | null;
  /** The sandbox's one credential fact: whether an API key can stay outside it. */
  headerProxy: boolean;
};

export const readControllerSandboxRoute = async (
  pool: Database,
  orgId: string,
): Promise<ControllerSandboxRoute> => {
  return controllerSandboxRoute((await readControllerSandboxSelection(pool, orgId)).provider);
};

/**
 * Reviews and analysis run where the trials run. A sandbox with no header proxy cannot keep the
 * key out, so the key is delivered into it like a trial's.
 */
export const controllerSandboxRoute = (provider: string): ControllerSandboxRoute => {
  const profile = sandboxProviderProfile(provider);
  return {
    mode: 'local',
    provider: profile.local ? null : provider,
    headerProxy: profile.keepsKeyOut,
  };
};
