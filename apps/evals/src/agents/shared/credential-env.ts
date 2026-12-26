import { InvariantError } from '@malm/contracts';
import { evalAgentCredentialEnv, type EvalAgent } from '@malm/eval-contracts';

/** The key env of an agent that runs on an API key; a plan agent reads its login file instead. */
export const requireCredentialEnv = (agent: EvalAgent): string => {
  const name = evalAgentCredentialEnv(agent);
  if (name === undefined) {
    throw new InvariantError(
      `The ${agent.harness} agent pays with a plan login and has no API key.`,
    );
  }
  return name;
};
