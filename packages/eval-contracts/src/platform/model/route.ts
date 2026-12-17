import { evalAgentSchema } from '../../config/eval-agent.schema.ts';
import type { EvalAgent } from '../../config/eval-agent.schema.ts';

import { modelRouteSchema } from './route.schema.ts';

/** Clients keep their native wire protocol; grants bind the provider and exact wire model. */
export const modelRouteForAgent = (agent: EvalAgent) => {
  evalAgentSchema.parse(agent);
  const [provider, ...parts] = agent.model.split('/');
  return modelRouteSchema.parse(
    agent.kind === 'opencode'
      ? { provider, model: parts.join('/') }
      : {
          provider: agent.kind === 'claude' ? 'anthropic' : 'openai',
          model: agent.model.replace(agent.kind === 'claude' ? /^anthropic\//u : /^openai\//u, ''),
        },
  );
};
