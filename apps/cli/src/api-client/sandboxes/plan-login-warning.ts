import type { PlanAuth } from '@malm/eval-contracts';
import { dockerSandboxProvider } from '@malm/contracts';

/**
 * The warning a run needs when the selected sandbox cannot keep a plan login
 * out of the trial. Local Docker has no provider proxy, so the login Malm holds
 * for the run is delivered into the container where the trial can read it.
 */
export const planLoginInSandboxWarning = (provider: string, plan?: PlanAuth): string | null =>
  provider === dockerSandboxProvider && plan
    ? `Local Docker runs trials in Docker on this machine, and the trial can read the ${plan === 'claude-plan' ? 'Claude' : 'ChatGPT'} plan login delivered to it. Run evaluations of code you do not trust on a hosted sandbox provider.`
    : null;
