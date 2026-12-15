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

export const prepareExecutionEnvironment = async (
  directory: string,
  config: EvalConfig,
  attempts: TrialRecord[],
  assigned?: Record<string, string>,
  modelCredentials?: TrialModelCredential[],
  planLogins: { file: string }[] = [],
) => {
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
  if (hostEnvironment['MALM_SECRET_FILES']) {
    secrets.push(
      ...Object.values(secretFilesSchema.parse(parseJson(hostEnvironment['MALM_SECRET_FILES']))),
    );
  }
  for (const binding of modelCredentials ?? []) {
    const value = hostEnvironment[binding.credential_env];
    if (!value?.trim()) {
      throw new Error('An assigned per-trial model credential is unavailable.');
    }
    secrets.push(value);
  }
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
