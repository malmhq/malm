import type { ExecutionControllerConfig } from '../config.schema.ts';
import type { ControllerSandboxMode } from '../sandbox/selection.ts';
import { controllerLocalChildHostSchema } from '@malm/eval-contracts';
import { childHostProof } from './child-pod.ts';
import { assertLocalChildAbsent } from './child-local.ts';

/**
 * A controller-local child runs inside this controller's container, so it cannot
 * outlive the container. Its proof is this process's own record that no live child
 * remains for the unit; a restarted controller starts with none.
 */
export const localChildHostProof = (unit: string, units: string[] = []) => {
  for (const member of new Set([unit, ...units])) {
    assertLocalChildAbsent(member);
  }
  return controllerLocalChildHostSchema.parse({
    kind: 'local',
    protocol: 'controller_local_child_v1',
    unit,
    children_absent: true,
    observed_at: new Date().toISOString(),
  });
};

/** The stop proof of the route this organization's sandbox choice takes. */
export const controllerHostProof = async (
  config: ExecutionControllerConfig,
  proof: { mode: ControllerSandboxMode; unit: string; units?: string[] },
) => {
  if (proof.mode === 'local') {
    return localChildHostProof(proof.unit, proof.units);
  }
  return proof.units
    ? childHostProof(config, proof.unit, proof.units)
    : childHostProof(config, proof.unit);
};
