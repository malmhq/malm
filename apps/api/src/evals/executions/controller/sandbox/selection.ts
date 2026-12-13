import type { Database } from '../../../../database/connection.ts';
import { dockerSandboxProvider, kubernetesSandboxProvider } from '@malm/contracts';
import { readSandboxSelection } from '../../../../sandboxes/service.ts';
import type { SandboxSelection } from '@malm/contracts';
import { scopeControllerConnections } from '../credential-gates.ts';

/**
 * The organization's sandbox choice under the controller's own tenant scope. The
 * table's controller policy reads `malm.org_id`, which this transaction sets first.
 */
export const readControllerSandboxSelection = (
  pool: Database,
  orgId: string,
): Promise<SandboxSelection> =>
  pool.transaction(async (client) => {
    await scopeControllerConnections(client, orgId);
    return readSandboxSelection(client, orgId);
  });

/** Where a saved review or an analysis runs: a placed Kubernetes sandbox or a controller-local child. */
export type ControllerSandboxMode = 'kubernetes' | 'local';

/**
 * Where a saved review or an analysis runs and, for a provider, which one. A provider
 * review is still a controller-local child; the child drives the sandbox of the
 * organization's provider instead of the local Docker daemon.
 */
export type ControllerSandboxRoute = {
  mode: ControllerSandboxMode;
  /** The provider a review or analysis runs in; null for Kubernetes and local Docker. */
  provider: string | null;
};

export const readControllerSandboxRoute = async (
  pool: Database,
  orgId: string,
): Promise<ControllerSandboxRoute> => {
  const selection = await readControllerSandboxSelection(pool, orgId);
  if (selection.provider === kubernetesSandboxProvider) {
    return { mode: 'kubernetes', provider: null };
  }
  // Local Docker has no provider proxy: its review keeps the local container.
  return {
    mode: 'local',
    provider: selection.provider === dockerSandboxProvider ? null : selection.provider,
  };
};

export const readControllerSandboxMode = async (
  pool: Database,
  orgId: string,
): Promise<ControllerSandboxMode> => (await readControllerSandboxRoute(pool, orgId)).mode;
