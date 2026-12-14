import { connectionFilesSchema, connectionRedactionValues, parseJson } from '@malm/contracts';
import type { EvalConfig, TrialRecord } from '@malm/eval-contracts';
import {
  loadEvaluationEnvironment,
  requiredEvaluationEnvironmentNames,
  resolveEvaluationEnvironment,
  resolvePublicRedactionSecrets,
} from '../../credentials.ts';
import { assignedEnvironmentConfig } from './work.ts';
import type { TrialModelCredential } from './assignment.schema.ts';

interface ExecutionEnvironmentOptions {
  attempts: TrialRecord[];
  assigned?: Record<string, string> | undefined;
  modelCredentials?: TrialModelCredential[] | undefined;
}

const connectionFileSecrets = (hostEnvironment: Record<string, string | undefined>) => {
  const files = hostEnvironment['MALM_CONNECTION_FILES'];
  return files ? Object.values(connectionFilesSchema.parse(parseJson(files))) : [];
};

const modelCredentialSecrets = (
  hostEnvironment: Record<string, string | undefined>,
  modelCredentials: TrialModelCredential[],
) =>
  modelCredentials.map((binding) => {
    const value = hostEnvironment[binding.credential_env];
    if (!value?.trim()) {
      throw new Error('An assigned per-trial model credential is unavailable.');
    }
    return value;
  });

export const prepareExecutionEnvironment = async (
  directory: string,
  config: EvalConfig,
  options: ExecutionEnvironmentOptions,
) => {
  const { attempts, assigned, modelCredentials } = options;
  const configuredEnvironment = assigned ?? (await loadEvaluationEnvironment(directory)).values;
  const hostEnvironment = assigned ?? process.env;
  const scoped = assigned ? assignedEnvironmentConfig(config, attempts) : config;
  const environment = resolveEvaluationEnvironment(
    scoped,
    requiredEvaluationEnvironmentNames(scoped),
    configuredEnvironment,
  );
  const secrets = await resolvePublicRedactionSecrets(config, {
    ...hostEnvironment,
    ...environment,
  });
  secrets.push(
    ...connectionFileSecrets(hostEnvironment),
    ...modelCredentialSecrets(hostEnvironment, modelCredentials ?? []),
  );
  return {
    configuredEnvironment,
    hostEnvironment,
    environment,
    secrets: connectionRedactionValues(secrets),
  };
};
