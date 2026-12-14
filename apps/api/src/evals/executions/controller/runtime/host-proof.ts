import { controllerLocalChildHostSchema } from '@malm/eval-contracts';
import type { ControllerSandboxMode } from '../sandbox/selection.ts';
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

/** The stop proof of a controller-local child; every sandbox now runs locally in Harbor. */
export const controllerHostProof = (
  _config: unknown,
  proof: { mode: ControllerSandboxMode; unit: string; units?: string[] },
) => localChildHostProof(proof.unit, proof.units);
