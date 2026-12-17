import { readFile } from 'node:fs/promises';
import {
  parseJson,
  planLoginSecrets,
  secretFilesSchema,
  secretRedactionValues,
} from '@malm/contracts';
import { trialEnvCarrier } from '@malm/eval-contracts';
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

/** An assignment holds each value under its own name's carrier, so an alias is already resolved. */
const withoutAliases = <T extends Pick<EvalConfig, 'env'>>(config: T): T => ({
  ...config,
  env: Object.fromEntries(
    Object.entries(config.env ?? {}).map(([name, value]) => [
      name,
      'from_env' in value ? { kind: 'env' as const, from_env: name } : value,
    ]),
  ),
});

/** The trial's values by the names it uses, read from their carriers. */
const trialValues = (config: EvalConfig, assigned: Record<string, string>) =>
  Object.fromEntries(
    requiredEvaluationEnvironmentNames(config).flatMap((name) => {
      const value = assigned[trialEnvCarrier(name)];
      return value === undefined ? [] : [[name, value]];
    }),
  );

export const prepareExecutionEnvironment = async (
  directory: string,
  config: EvalConfig,
  options: ExecutionEnvironmentOptions,
) => {
  const { attempts, assigned, modelCredentials, planLogins = [] } = options;
  const named = assigned ? withoutAliases(config) : config;
  const configuredEnvironment = assigned
    ? trialValues(named, assigned)
    : (await loadEvaluationEnvironment(directory)).values;
  const hostEnvironment = assigned ?? process.env;
  const scoped = assigned ? withoutAliases(assignedEnvironmentConfig(config, attempts)) : config;
  const environment = resolveEvaluationEnvironment(
    scoped,
    requiredEvaluationEnvironmentNames(scoped),
    configuredEnvironment,
  );
  // A trial's value wins over a provider credential of the same name.
  const secrets = await resolvePublicRedactionSecrets(named, {
    ...hostEnvironment,
    ...configuredEnvironment,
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
    // What Harbor receives: a trial's values only under their carriers, never under their own names.
    launchEnvironment: {
      ...hostEnvironment,
      ...Object.fromEntries(
        Object.entries(environment).map(([name, value]) => [trialEnvCarrier(name), value]),
      ),
    },
    environment,
    // A plan login is not expanded: its labels are not secrets.
    secrets: [...new Set([...secretRedactionValues(secrets), ...logins.flat()])],
  };
};
