import {
  harnessModel,
  modelKeyVariable,
  modelRouteForAgent,
  type EvalAgent,
} from '@malm/eval-contracts';
import { requireCredentialEnv } from '../shared/credential-env.ts';
import { harborAgentConfigurationSchema } from '../../execution/harbor/schemas/harbor-evaluation-job.schema.ts';
import { opencodeInstallation, opencodeVersion } from './installation.ts';

export const configureOpenCodeAgent = (
  agent: Extract<EvalAgent, { harness: 'opencode' }>,
  index: number,
  /** The in-pod Go plan credential file; set only when this OpenCode agent runs on the plan. */
  mountPath?: string,
) => {
  const { provider } = modelRouteForAgent(agent);
  const target = modelKeyVariable[provider];
  return {
    installation: opencodeInstallation,
    agent: harborAgentConfigurationSchema.parse({
      import_path: 'malm_agents:PreinstalledOpenCode',
      model_name: harnessModel(agent),
      resume_trajectory: true,
      env: mountPath ? {} : { [target]: `malm-agent-${String(index)}-placeholder` },
      kwargs: {
        version: opencodeVersion,
        ...(mountPath
          ? { mounted_api_key_path: mountPath }
          : { direct_credential: { source: requireCredentialEnv(agent), target } }),
        opencode_config: { enabled_providers: [provider] },
      },
    }),
  };
};
