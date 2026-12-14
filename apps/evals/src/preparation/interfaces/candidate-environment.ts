import type { EvalConfig } from '@malm/eval-contracts';

import { modelCredentialNames, resolveEvaluationEnvironment } from '../../credentials.ts';

/** Candidate settings exclude model-provider credentials and unresolved secrets. */
export const candidateEnvironmentNames = (config: EvalConfig) => {
  const modelCredentials = new Set(modelCredentialNames(config));
  return Object.keys(config.env ?? {}).filter(
    (name) =>
      !modelCredentials.has(name) &&
      !(config.env?.[name] !== undefined && 'secret' in config.env[name]),
  );
};

export const resolveCandidateEnvironment = (
  config: EvalConfig,
  environment: NodeJS.ProcessEnv = process.env,
): Record<string, string> =>
  resolveEvaluationEnvironment(config, candidateEnvironmentNames(config), environment);
