import { CliError } from '../../../errors.ts';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import {
  evaluationSchema,
  evaluationWriteSchema,
  evaluationUpdateSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { accountArguments, type loadAccount } from '../../account.ts';
import { requestApiJson, readApiJson, apiClientError } from '../../client.ts';
import type { setupOperationSchema } from './setup.schema.ts';
import { setupConflict } from './errors.ts';

export const jsonHash = (value: Parameters<typeof toJsonValue>[0]) =>
  canonicalJson(toJsonValue(value)).hash;
/** The hash a run's sealed evidence names; an old run's config was rewritten after sealing. */
export const sealedConfigHash = (execution: {
  config_snapshot: Parameters<typeof toJsonValue>[0];
  sealed_config_sha256?: string | undefined;
}) => execution.sealed_config_sha256 ?? jsonHash(execution.config_snapshot);
/** The command that reads the newer cloud definition before a conflicting retry. */
export const readDefinitionArgv = (
  account: Awaited<ReturnType<typeof loadAccount>>,
  evaluationId: string,
) => ['malm', ...accountArguments(account), 'eval', 'show', '--evaluation', evaluationId];
export const scopeFor = (account: Awaited<ReturnType<typeof loadAccount>>) => ({
  origin: account.origin,
  profile: account.profile,
  organization_id: account.identity.organization.id,
});
export const evaluationPath = (org: string, id?: string) =>
  `/v1/orgs/${org}/evaluations${id ? `/${id}` : ''}`;
export const readDefinition = async (
  account: Awaited<ReturnType<typeof loadAccount>>,
  id: string,
) => {
  const result = await readApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: evaluationPath(account.identity.organization.id, id),
    },
    evaluationSchema,
    { maxBytes: 2 * 1024 ** 2 },
  );
  if (result.id !== id || result.org_id !== account.identity.organization.id) {
    throw apiClientError(
      'EVALUATION_SCOPE_INVALID',
      'The returned evaluation does not match this account.',
    );
  }
  return result;
};
export const definitionMatches = (
  operation: z.infer<typeof setupOperationSchema>,
  evaluation: z.infer<typeof evaluationSchema>,
) => {
  return (
    evaluation.name === operation.config.name &&
    jsonHash(evaluation.config) === jsonHash({ ...operation.config, evaluation_id: evaluation.id })
  );
};

type Account = Awaited<ReturnType<typeof loadAccount>>;
type Operation = z.infer<typeof setupOperationSchema>;

const revisionConflict = (
  account: Account,
  target: { evaluationId: string; firstCreate: boolean },
  message: string,
) =>
  setupConflict(message, {
    ...target,
    ...(target.firstCreate ? {} : { nextArgv: readDefinitionArgv(account, target.evaluationId) }),
  });

/** The definition is already saved: its revision must still be the one the receipt expects. */
const readSavedDefinition = async (
  account: Account,
  operation: Operation,
  firstCreate: boolean,
) => {
  if (!operation.evaluation_id || !operation.expected_revision) {
    throw apiClientError('SETUP_INCOMPLETE', 'Saved definition is absent.');
  }
  const current = await readDefinition(account, operation.evaluation_id);
  if (current.revision !== operation.expected_revision || !definitionMatches(operation, current)) {
    throw revisionConflict(
      account,
      { evaluationId: operation.evaluation_id, firstCreate },
      'The cloud definition changed. Resolve its revision before setup.',
    );
  }
  return current;
};

/** A resumed first create may have succeeded: only the definition the user names is safe to adopt. */
const readRecoveredCreate = async (
  account: Account,
  operation: Operation,
  recoveryId: string | undefined,
) => {
  if (!recoveryId) {
    throw new CliError({
      code: 'SETUP_CREATE_UNCERTAIN',
      message: 'The previous definition creation may have succeeded.',
      hint: 'Use malm eval list to locate it, then repeat setup --resume --evaluation <id>. This command will not create another definition.',
    });
  }
  const current = await readDefinition(account, recoveryId);
  if (!definitionMatches(operation, current)) {
    throw setupConflict('The selected cloud definition differs from the saved creation request.', {
      evaluationId: recoveryId,
      firstCreate: true,
    });
  }
  return current;
};

/** The update may already have landed: return it when it did, undefined when it must be sent. */
const readResumedUpdate = async (
  account: Account,
  operation: Operation & { evaluation_id: string },
  firstCreate: boolean,
) => {
  const current = await readDefinition(account, operation.evaluation_id);
  if (
    current.revision === (operation.expected_revision ?? 0) + 1 &&
    definitionMatches(operation, current)
  ) {
    return current;
  }
  if (current.revision !== operation.expected_revision) {
    throw revisionConflict(
      account,
      { evaluationId: operation.evaluation_id, firstCreate },
      'The cloud revision changed during setup.',
    );
  }
  return undefined;
};

const writeDefinition = async (account: Account, operation: Operation) => {
  const body = operation.evaluation_id
    ? evaluationUpdateSchema.parse({
        config: { ...operation.config, evaluation_id: operation.evaluation_id },
        expected_revision: operation.expected_revision,
      })
    : evaluationWriteSchema.parse({ config: operation.config });
  return requestApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: evaluationPath(account.identity.organization.id, operation.evaluation_id ?? undefined),
    },
    evaluationSchema,
    {
      method: operation.evaluation_id ? 'PUT' : 'POST',
      json: toJsonValue(
        operation.evaluation_id
          ? { config: body.config, expected_revision: operation.expected_revision }
          : { config: body.config },
      ),
      statuses: operation.evaluation_id ? [200] : [201],
      maxBytes: 2 * 1024 ** 2,
    },
  );
};

const assertWrittenDefinition = (
  account: Account,
  operation: Operation,
  result: z.infer<typeof evaluationSchema>,
) => {
  if (
    result.org_id !== account.identity.organization.id ||
    (operation.evaluation_id && result.id !== operation.evaluation_id) ||
    !definitionMatches(operation, result)
  ) {
    throw apiClientError(
      'EVALUATION_SCOPE_INVALID',
      'The returned definition differs from the saved setup request.',
    );
  }
};

export const syncDefinition = async (
  account: Account,
  operation: Operation,
  options: { resume: boolean; recoveryId?: string | undefined; firstCreate?: boolean },
) => {
  const { resume, recoveryId, firstCreate = false } = options;
  if (operation.stage === 'inputs') {
    return readSavedDefinition(account, operation, firstCreate);
  }
  if (resume && operation.evaluation_id === null) {
    return readRecoveredCreate(account, operation, recoveryId);
  }
  if (resume && operation.evaluation_id) {
    const landed = await readResumedUpdate(
      account,
      { ...operation, evaluation_id: operation.evaluation_id },
      firstCreate,
    );
    if (landed) {
      return landed;
    }
  }
  const result = await writeDefinition(account, operation);
  assertWrittenDefinition(account, operation, result);
  return result;
};
