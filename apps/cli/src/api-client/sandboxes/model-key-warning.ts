import { sandboxProfile } from '@malm/contracts';
import type { SandboxProvider } from '@malm/contracts';
import { credentialDelivery } from '@malm/eval-contracts';

/**
 * The warning a run needs when the selected sandbox cannot keep the model key
 * out of the trial. A sandbox with no header proxy (local Docker today) gets the
 * key Malm holds for the trial delivered into the container, where the trial can read it.
 */
export const modelKeyInSandboxWarning = (provider: SandboxProvider): string | null =>
  credentialDelivery('api-key', { headerProxy: sandboxProfile(provider).keepsKeyOut }) ===
  'delivered'
    ? 'Local Docker runs trials in Docker on this machine, and the trial can read the model key delivered to it. Run evaluations of code you do not trust on a hosted sandbox provider.'
    : null;
