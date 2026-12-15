import { planDisplayName } from '@malm/eval-contracts';
import type { PlanAuth } from '@malm/eval-contracts';

/**
 * The warning a run needs whenever a plan login is delivered. A plan login is always
 * delivered, on every sandbox, so the agent can read it there; name each login and the sandbox.
 */
export const planLoginInSandboxWarning = (
  provider: string,
  plans: readonly PlanAuth[],
): string | null =>
  plans.length > 0
    ? `The agent can read the ${plans.map(planDisplayName).join(' and ')} plan login delivered to the ${provider} sandbox. Run evaluations of code you do not trust on an API key, which a sandbox with a header proxy keeps out of the agent's reach.`
    : null;
