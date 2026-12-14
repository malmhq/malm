import type { PlanAuth } from '@malm/eval-contracts';
import { planDisplayName } from '@malm/eval-contracts';
import { dockerSandboxProvider } from '@malm/contracts';

/**
 * The warning a run needs when the selected sandbox cannot keep a plan login
 * out of the trial. Local Docker has no provider proxy, so the logins Malm holds
 * for the run are delivered into the container where the trial can read them.
 */
export const planLoginInSandboxWarning = (
  provider: string,
  plans: readonly PlanAuth[],
): string | null =>
  provider === dockerSandboxProvider && plans.length > 0
    ? `Local Docker runs trials in Docker on this machine, and the trial can read the ${plans.map(planDisplayName).join(' and ')} plan login delivered to it. Run evaluations of code you do not trust on a hosted sandbox provider.`
    : null;
