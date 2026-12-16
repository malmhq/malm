import { readFile } from 'node:fs/promises';
import {
  parseJson,
  planLoginSecrets,
  secretFilesSchema,
  secretRedactionValues,
} from '@malm/contracts';
import type { EvalConfig, TrialRecord } from '@malm/eval-contracts';
import {
  loadEvaluationEnvironment,
  requiredEvaluationEnvironmentNames,
  resolveEvaluationEnvironment,
  resolvePublicRedactionSecrets,
} from '../../credentials.ts';
import { assignedEnvironmentConfig } from './work.ts';
import type { TrialModelCredential } from './assignment.schema.ts';
import { EvaluationError } from '../errors.ts';
import { executionFailures } from '../errors.catalogue.ts';

interface ExecutionEnvironmentOptions {
  attempts: TrialRecord[];
  assigned?: Record<string, string> | undefined;
  modelCredentials?: TrialModelCredential[] | undefined;
  planLogins?: { file: string }[] | undefined;
}

const secretFileSecrets = (hostEnvironment: Record<string, string | undefined>) => {
  const files = hostEnvironment['MALM_SECRET_FILES'];
  return files ? Object.values(secretFilesSchema.parse(parseJson(files))) : [];
};

const modelCredentialSecrets = (
  hostEnvironment: Record<string, string | undefined>,
  modelCredentials: TrialModelCredential[],
) =>
  modelCredentials.map((binding) => {
    const value = hostEnvironment[binding.credential_env];
    if (!value?.trim()) {
      throw new EvaluationError(executionFailures.assignedCredentialUnavailable);
    }
    return value;
  });

export const prepareExecutionEnvironment = async (
  directory: string,
  config: EvalConfig,
  options: ExecutionEnvironmentOptions,
) => {
  const { attempts, assigned, modelCredentials, planLogins = [] } = options;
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
    ...secretFileSecrets(hostEnvironment),
    ...modelCredentialSecrets(hostEnvironment, modelCredentials ?? []),
  );
  const logins = await Promise.all(
    planLogins.map(async (login) => planLoginSecrets(await readFile(login.file, 'utf8'))),
  );
  return {
    configuredEnvironment,
    hostEnvironment,
    environment,
    // A plan login is not expanded: its labels are not secrets.
    secrets: [...new Set([...secretRedactionValues(secrets), ...logins.flat()])],
  };
};
