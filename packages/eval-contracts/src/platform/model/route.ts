import { evalAgentSchema } from '../../config/eval-agent.schema.ts';
import type { EvalAgent } from '../../config/eval-agent.schema.ts';

import { modelRouteSchema } from './route.schema.ts';

const nameOf = (model: string) => model.slice(model.indexOf('/') + 1);

/** The model as the agent's harness takes it: OpenCode names the host, the others only the model. */
export const harnessModel = (agent: { harness: string; model: string; host: string }): string =>
  agent.harness === 'opencode' ? `${agent.host}/${nameOf(agent.model)}` : nameOf(agent.model);

/** The model as people read it, naming the host only when it is not the lab's own API. */
export const agentModelLabel = ({ model, host }: { model: string; host: string }): string =>
  model.startsWith(`${host}/`) ? model : `${model} (${host})`;

/** Clients keep their native wire protocol; grants bind the provider and exact wire model. */
export const modelRouteForAgent = (agent: EvalAgent) => {
  evalAgentSchema.parse(agent);
  return modelRouteSchema.parse({ provider: agent.host, model: nameOf(agent.model) });
};
