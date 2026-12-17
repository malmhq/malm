import { evalAgentPlans } from '@malm/eval-contracts';
import type { evalModelAgents, PlanAuth } from '@malm/eval-contracts';

export type PlanRole = { role: 'trials' | 'reviewer' | 'analyst'; plan: PlanAuth };
type PlanConfig = Parameters<typeof evalModelAgents>[0];

/** Which role runs on which plan, as eval.json names them. */
export const planRoles = (config: PlanConfig): PlanRole[] =>
  (
    [
      ['trials', config.agents.trials],
      ['reviewer', config.agents.reviewer ? [config.agents.reviewer] : []],
      ['analyst', config.agents.analyst ? [config.agents.analyst] : []],
    ] as const
  ).flatMap(([role, agents]) => evalAgentPlans(agents).map((plan) => ({ role, plan })));
