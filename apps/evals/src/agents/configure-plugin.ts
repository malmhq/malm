import { EvaluationError } from '../execution/errors.ts';
import { agentsErrors } from './errors.ts';
import { agentPluginFormats } from '@malm/eval-contracts';
import type { EvalAgent, PreparedEvalCandidate, PluginFormat } from '@malm/eval-contracts';

export const requirePluginCompatibility = (agents: EvalAgent[], format: PluginFormat) => {
  for (const agent of agents) {
    if (!agentPluginFormats[agent.harness].includes(format)) {
      throw new EvaluationError(agentsErrors.pluginFormatUnsupported(agent.harness, format));
    }
  }
};

export const configureEvaluationPlugin = (
  agent: EvalAgent,
  candidate: Extract<PreparedEvalCandidate, { kind: 'plugin' }>,
) => {
  requirePluginCompatibility([agent], candidate.format);
  return {
    root: candidate.root,
    name: candidate.identity.name,
    ...(candidate.entry ? { entry: candidate.entry } : {}),
  };
};
