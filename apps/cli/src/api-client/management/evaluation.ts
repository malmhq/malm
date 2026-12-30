import { isErrorCode } from '../../error-codes.ts';
import { dirname, resolve, basename } from 'node:path';
import type { z } from 'zod';
import { CliError } from '../../errors.ts';
import type { evaluationSetupConfigSchema } from '@malm/eval-contracts';
import { optionalLocalJson } from '../files/local.ts';
import { jsonHash } from '../evals/setup/definition.ts';
import { setupOperationSchema, evalLockSchema } from '../evals/setup/setup.schema.ts';
import { readEvalConfig, type EvalReferences } from '../evals/setup/references.ts';
import { evalLockPath, evalPendingPath, applySecretPins } from '../evals/setup/lock.ts';
import { accountOptionsSchema } from '../account.schema.ts';
import { accountGuidance, accountOptionArguments } from '../account.ts';
import { impliedServerOrigin, readyLocalServerOrigin, resolveApiOrigin } from '../origin.ts';
import { blockedStep, readyStep, type SetupStepState } from './evaluation-step.ts';

type Config = z.infer<typeof evaluationSetupConfigSchema>;
type LockEntry = z.infer<typeof evalLockSchema>['entries'][number];
type PendingOperation = z.infer<typeof setupOperationSchema>;
type AccountScope = z.input<typeof accountOptionsSchema>;
type Validation = {
  code: string;
  message: string;
  hint: string;
  details: CliError['details'];
};

const readConfiguration = async (
  path: string,
): Promise<{
  config: Config | null;
  references: EvalReferences;
  validation: Validation | null;
}> => {
  try {
    const { config, references } = await readEvalConfig(path);
    return { config, references, validation: null };
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error;
    }
    const { code, message, hint, details } = error;
    return { config: null, references: [], validation: { code, message, hint, details } };
  }
};

/** The retained setup state for this configuration: its pending operation and lock entries. */
const readSetupState = async (path: string) => {
  const pendingPath = evalPendingPath(dirname(path), basename(path));
  let lockState: z.infer<typeof evalLockSchema> | null = null;
  let pending: PendingOperation | null = null;
  let lockError: string | null = null;
  try {
    pending = await optionalLocalJson(pendingPath, setupOperationSchema);
    lockState = await optionalLocalJson(evalLockPath(dirname(path)), evalLockSchema);
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error;
    }
    lockError = error.code;
  }
  return {
    pendingPath,
    lockError,
    entries: lockState?.entries ?? [],
    pendingOperation: pending?.config_path === path ? pending : null,
  };
};

const matchesConfig = (
  candidate: LockEntry,
  configName: string,
  organization: string | undefined,
) =>
  candidate.config === configName &&
  (organization === undefined || candidate.organization_id === organization);

/** An origin named by the retained setup; several are ambiguous unless the local server is one. */
const pickOrigin = (named: string[], localOrigin: string | undefined, configName: string) => {
  if (named.length === 1) {
    return named[0];
  }
  if (named.length === 0) {
    return localOrigin;
  }
  if (localOrigin !== undefined && named.includes(localOrigin)) {
    return localOrigin;
  }
  // Anything else is ambiguous: never fall back to the hosted API silently.
  throw new CliError({
    code: 'SETUP_ORIGIN_AMBIGUOUS',
    message: `${configName} is retained for more than one API origin: ${named.join(', ')}.`,
    hint: 'Pass --api-origin with the origin to inspect.',
    exitCode: 2,
  });
};

// The lock keeps resolved origins, so match the resolved spelling of a named local server.
const namedOrigin = async (account: AccountScope) => {
  const named = account.apiOrigin ?? process.env['MALM_API_ORIGIN'];
  if (named === undefined) {
    return undefined;
  }
  return resolveApiOrigin({
    apiOrigin: named,
    profile: account.profile ?? 'default',
    allowLoopbackHttp: account.allowLoopbackHttp ?? false,
  }).catch(() => named);
};

const selectRetained = async (
  path: string,
  account: AccountScope,
  retained: { entries: LockEntry[]; pendingOperation: PendingOperation | null },
) => {
  const configName = basename(path);
  const { entries, pendingOperation } = retained;
  const explicitOrigin = await namedOrigin(account);
  const namedOrigins = pendingOperation
    ? [pendingOperation.origin]
    : [
        ...new Set(
          entries
            .filter((candidate) => matchesConfig(candidate, configName, account.org))
            .map((c) => c.origin),
        ),
      ];
  // Retained origins win over the implied server; with none or several, the last login or the
  // local record decides and must be usable (or absent), as in resolveApiOrigin. A single retained origin never reads it.
  const localOrigin =
    explicitOrigin === undefined && namedOrigins.length !== 1
      ? (await impliedServerOrigin(profileFor(account, pendingOperation)))?.origin
      : await readyLocalServerOrigin();
  const requestedOrigin = explicitOrigin ?? pickOrigin(namedOrigins, localOrigin, configName);
  // Match only this configuration: the basename must agree, and any origin or
  // organization the caller named must agree too. An ambiguous match selects nothing
  // rather than an arbitrary entry.
  const candidates = entries.filter(
    (candidate) =>
      matchesConfig(candidate, configName, account.org) &&
      (requestedOrigin === undefined || candidate.origin === requestedOrigin),
  );
  return {
    entry: candidates.length === 1 ? candidates[0] : undefined,
    requestedOrigin,
    localOrigin,
  };
};

const allowsLoopbackHttp = (
  flag: boolean | undefined,
  origins: {
    apiOrigin: string | undefined;
    localOrigin: string | undefined;
    retained: string | undefined;
  },
) =>
  flag === true ||
  (origins.localOrigin !== undefined && origins.apiOrigin === origins.localOrigin) ||
  origins.retained?.startsWith('http:') === true;

const profileFor = (account: AccountScope, pendingOperation: PendingOperation | null) =>
  account.profile ?? pendingOperation?.profile ?? 'default';

const selectedScopeFor = (
  account: AccountScope,
  pendingOperation: PendingOperation | null,
  selection: Awaited<ReturnType<typeof selectRetained>>,
) => {
  const retained = pendingOperation ?? selection.entry;
  const apiOrigin = selection.requestedOrigin ?? retained?.origin;
  return {
    apiOrigin,
    profile: profileFor(account, pendingOperation),
    org: account.org ?? retained?.organization_id,
    allowLoopbackHttp: allowsLoopbackHttp(account.allowLoopbackHttp, {
      apiOrigin,
      localOrigin: selection.localOrigin,
      retained: retained?.origin,
    }),
  };
};

const resolveScope = async (selectedScope: unknown, pendingOperation: PendingOperation | null) => {
  const parsedScope = accountOptionsSchema.safeParse(selectedScope);
  if (!parsedScope.success) {
    return { parsedScope, args: [], scopeError: 'SETUP_SCOPE_INVALID' };
  }
  try {
    const args = await accountOptionArguments(parsedScope.data);
    const mismatch =
      pendingOperation &&
      (args[1] !== pendingOperation.origin ||
        parsedScope.data.org !== pendingOperation.organization_id);
    return { parsedScope, args, scopeError: mismatch ? 'SETUP_SCOPE_INVALID' : null };
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error;
    }
    return { parsedScope, args: [], scopeError: error.code };
  }
};

const matchesLock = (
  config: Config | null,
  references: EvalReferences,
  entry: LockEntry | undefined,
) =>
  Boolean(
    config &&
    entry &&
    jsonHash(references) === jsonHash(entry.references ?? []) &&
    jsonHash({ ...applySecretPins(config, entry), evaluation_id: entry.evaluation_id }) ===
      entry.config_sha256,
  );

const matchesPending = (config: Config | null, pendingOperation: PendingOperation | null) =>
  Boolean(
    config && pendingOperation && jsonHash(config) === jsonHash(pendingOperation.authored_config),
  );

const describeConfiguration = (
  config: Config | null,
  validation: Validation | null,
  path: string,
) => {
  const problem = isErrorCode(validation?.code, 'LOCAL_FILE_MISSING') ? 'missing' : 'invalid';
  return {
    status: config ? 'valid' : problem,
    path,
    error_code: validation?.code ?? null,
    validation,
  };
};

const describeEntry = (entry: LockEntry | undefined, matches: boolean) =>
  entry
    ? {
        evaluation_id: entry.evaluation_id,
        revision: entry.revision,
        matches_local_configuration: matches,
        server_revision: 'not_checked',
      }
    : null;

const describePending = (
  pendingOperation: PendingOperation | null,
  receipt: { path: string; matches: boolean },
) =>
  pendingOperation
    ? {
        receipt_path: receipt.path,
        stage: pendingOperation.stage,
        evaluation_id: pendingOperation.evaluation_id,
        matches_local_configuration: receipt.matches,
        input_paths: pendingOperation.files.map((file) => file.path),
      }
    : null;

/** A plain setup is offered only for a valid, unblocked configuration that differs from its lock. */
const canSetup = (state: SetupStepState, blocked: boolean, matches: boolean) =>
  Boolean(state.config) && !state.pendingOperation && !blocked && !matches;

const describeAccountSetup = async (
  scope: Awaited<ReturnType<typeof resolveScope>>,
  lockError: string | null,
  directory: string,
) =>
  scope.parsedScope.success && !scope.scopeError && !lockError
    ? await accountGuidance(scope.parsedScope.data, directory)
    : null;

export const inspectEvaluation = async (
  directory: string,
  selected: string,
  account: AccountScope = {},
) => {
  const path = resolve(directory, selected);
  const { config, references, validation } = await readConfiguration(path);
  const setup = await readSetupState(path);
  const { pendingOperation, lockError } = setup;
  const selection = await selectRetained(path, account, setup);
  const scope = await resolveScope(
    selectedScopeFor(account, pendingOperation, selection),
    pendingOperation,
  );
  const { entry } = selection;
  const matches = matchesLock(config, references, entry);
  const pendingMatches = matchesPending(config, pendingOperation);
  const prefix = ['malm', ...scope.args];
  const state: SetupStepState = {
    lockError,
    scopeError: scope.scopeError,
    config,
    retained: Boolean(pendingOperation ?? entry),
    pendingOperation,
    pendingMatches,
    validationCode: validation?.code,
    prefix,
    path,
    pendingPath: setup.pendingPath,
  };
  const blocked = blockedStep(state);
  const step = blocked ?? readyStep(state);
  return {
    configuration: describeConfiguration(config, validation, path),
    last_synchronization: describeEntry(entry, matches),
    pending_synchronization: describePending(pendingOperation, {
      path: setup.pendingPath,
      matches: pendingMatches,
    }),
    receipt_error: lockError,
    scope_error: scope.scopeError,
    next: step.next,
    next_action: step.argv ? { argv: step.argv, cwd: directory } : null,
    setup_action: canSetup(state, blocked !== undefined, matches)
      ? { argv: [...prefix, 'eval', 'setup', '--config', path], cwd: directory }
      : null,
    account_setup: await describeAccountSetup(scope, lockError, directory),
  };
};
