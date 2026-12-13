import type { Database } from '../../../../database/connection.ts';
import { kubernetesSandboxProvider } from '@malm/contracts';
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

export const readControllerSandboxMode = async (
  pool: Database,
  orgId: string,
): Promise<ControllerSandboxMode> => {
  const selection = await readControllerSandboxSelection(pool, orgId);
  return selection.provider === kubernetesSandboxProvider ? 'kubernetes' : 'local';
};
