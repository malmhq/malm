export * from './eval-requirements.schema.ts';
export * from './eval-env.schema.ts';
export * from './eval-interface.schema.ts';
import type { EvalAgent } from './eval-requirements.schema.ts';

/** The env entry naming an API-key agent's key; a plan agent has none. */
export const evalAgentCredentialEnv = (agent: EvalAgent): string | undefined =>
  agent.auth.kind === 'api-key' ? agent.auth.key_env : undefined;

type ModelAgents = {
  agents: {
    trials: readonly EvalAgent[];
    reviewer?: EvalAgent | undefined;
    analyst?: EvalAgent | undefined;
  };
};

/** Every agent that calls a model: the trial agents, then the reviewer and analyst when set. */
export const evalModelAgents = (config: ModelAgents): EvalAgent[] => [
  ...config.agents.trials,
  ...(config.agents.reviewer ? [config.agents.reviewer] : []),
  ...(config.agents.analyst ? [config.agents.analyst] : []),
];

/** The agent that reviews a trial: the reviewer block, else the trial's own agent. */
export const evalReviewerAgent = (config: ModelAgents, trialAgent: EvalAgent): EvalAgent =>
  config.agents.reviewer ?? trialAgent;

/** The agent that runs analysis: the analyst block, else the chosen trial agent. */
export const evalAnalystAgent = (config: ModelAgents, trialAgent: EvalAgent): EvalAgent =>
  config.agents.analyst ?? trialAgent;
