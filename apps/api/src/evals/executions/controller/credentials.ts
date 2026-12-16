import { join } from 'node:path';
import type { z } from 'zod';
import type { Database, Transaction } from '../../../database/connection.ts';
import {
  ApiError,
  InvariantError,
  canonicalJson,
  isReservedEnvironmentName,
  secretRedactionValues,
  toJsonValue,
} from '@malm/contracts';
import { evalAgentCredentialEnv, evalModelAgents } from '@malm/eval-contracts';
import type {
  EvalConfig,
  ControllerScope,
  controllerActionClaimSchema,
} from '@malm/eval-contracts';
import { observationSecretReference, readExecutionSecrets } from '../../secrets.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import { secretOAuth } from '../../../secrets/oauth.ts';
import { ControllerOperationError } from './diagnostics.ts';
import { withControllerAttempt } from './ownership.ts';
import { controllerActionEligible, withControllerAction } from './actions/ownership.ts';
import {
  secretKeyUnavailable,
  loadSecretCipher,
  readCredentialsPayload,
} from '../../../secrets/encryption.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { optionalControllerFact, saveControllerFact } from './state.ts';
import { controllerTargetCredentialsSchema } from './credentials.schema.ts';
import { secretChanged } from '../../../secrets/oauth-errors.ts';
import { attemptNotStartable } from '../execution-errors.ts';

// A token must outlive the trial (runtime adds a 15 s margin). shortcut: no trial timeout
// exists yet, so this reuses the 20 minute preparation default; use the real limit when one does.
const TRIAL_TOKEN_SECONDS = 20 * 60;

export const controllerTargetRedactionValues = (
  credentials: z.infer<typeof controllerTargetCredentialsSchema>,
) => {
  const storeValues = credentials.policy.flatMap(({ reference, vault }) => {
    const value = credentials.environment[reference];
    return vault && value ? [value] : [];
  });
  return [...new Set([...credentials.secrets, ...secretRedactionValues(storeValues)])];
};

type TargetCredentials = z.infer<typeof controllerTargetCredentialsSchema>;
type SecretRow = Awaited<ReturnType<typeof readExecutionSecrets>>[number];
type ConfiguredValue = NonNullable<EvalConfig['env']>[string];
type SecretReference = Extract<ConfiguredValue, { secret: string }>;
type ControllerCredentialConfig = Pick<
  ExecutionControllerConfig,
  'SECRET_KEYS_FILE' | 'CONTROLLER_REHEARSAL'
>;

/** One trial's or preparation's target credential delivery. */
export type TargetCredentialRequest = {
  pool: Database;
  scope: ControllerScope | z.infer<typeof controllerActionClaimSchema>;
  evaluation: EvalConfig;
  directory: string;
  signal: AbortSignal;
};

type SecretSource = {
  request: TargetCredentialRequest;
  rows: SecretRow[];
  values: Map<string, string | undefined>;
  observerIds: Set<string | undefined>;
  oauthService: ReturnType<typeof secretOAuth> | undefined;
};

const readScopedSecrets = async (
  client: Transaction,
  { scope, evaluation }: TargetCredentialRequest,
) => {
  await scopeControllerSecrets(client, scope.org_id);
  return readExecutionSecrets(client, { orgId: scope.org_id, config: evaluation });
};

/** Read the referenced secrets only while the trial or preparation still owns its work. */
const ownedTargetSecrets = (request: TargetCredentialRequest) => {
  const { pool, scope } = request;
  if ('trial_id' in scope) {
    return withControllerAttempt(pool, scope, async (client, _attempt, startable) => {
      if (!startable) {
        throw attemptNotStartable('Trial ownership or policy prevents credential delivery.');
      }
      return readScopedSecrets(client, request);
    });
  }
  return withControllerAction(pool, scope, async (client, row, action) => {
    if (!controllerActionEligible(row, action)) {
      throw new ApiError({
        status: 409,
        code: 'EXECUTION_PREPARATION_DENIED',
        message: 'Preparation cannot start under current policy.',
      });
    }
    return readScopedSecrets(client, request);
  });
};

const savedTargetCredentials = (
  existing: TargetCredentials,
  scope: TargetCredentialRequest['scope'],
  hash: string,
) => {
  if (
    existing.config_sha256 !== hash ||
    canonicalJson(toJsonValue(existing.scope)).hash !== canonicalJson(toJsonValue(scope)).hash
  ) {
    throw new InvariantError('Original target credential ownership changed.');
  }
  return { ...existing, secrets: controllerTargetRedactionValues(existing) };
};

const secretSource = async (
  config: ControllerCredentialConfig,
  request: TargetCredentialRequest,
  { rows, observerIds }: Pick<SecretSource, 'rows' | 'observerIds'>,
): Promise<SecretSource> => {
  const cipher = rows.length ? await loadSecretCipher(config.SECRET_KEYS_FILE) : undefined;
  const values = new Map<string, string | undefined>();
  if (rows.length) {
    if (!cipher) {
      throw secretKeyUnavailable();
    }
    for (const row of rows) {
      values.set(row.id, readCredentialsPayload(cipher, row).value);
    }
  }
  return {
    request,
    rows,
    values,
    observerIds,
    oauthService: cipher ? secretOAuth(cipher) : undefined,
  };
};

const refreshedOAuth = async (
  request: TargetCredentialRequest,
  service: ReturnType<typeof secretOAuth>,
  row: SecretRow,
) => {
  const { pool, scope } = request;
  const tenant: Parameters<typeof service.runtime>[0] = (work) =>
    pool.transaction(async (tx) => {
      await scopeControllerSecrets(tx, scope.org_id);
      return work(tx, { id: scope.org_id });
    });
  try {
    return await service.runtime(tenant, row, TRIAL_TOKEN_SECONDS);
  } catch (error) {
    if (
      !(error instanceof ApiError) ||
      (error.code !== 'SECRET_RECONNECT_REQUIRED' && error.code !== 'SECRET_CHANGED')
    ) {
      throw error;
    }
    // A concurrent trial of the same secret may have rotated the grant first: use its tokens.
    const current = (await pool.transaction((tx) => readScopedSecrets(tx, request))).find(
      (item) => item.id === row.id,
    );
    if (!current || current.encrypted_token === row.encrypted_token) {
      throw error;
    }
    return service.runtime(tenant, current, TRIAL_TOKEN_SECONDS);
  }
};

const approvedSecretReference = (
  name: string,
  value: ConfiguredValue,
  observerIds: Set<string | undefined>,
): SecretReference => {
  if (!('secret' in value)) {
    throw new ControllerOperationError(
      'CONTROLLER_LAUNCH_FAILED',
      'Hosted target credentials must use approved secret references.',
    );
  }
  if (isReservedEnvironmentName(name)) {
    throw new ControllerOperationError(
      'CONTROLLER_LAUNCH_FAILED',
      'Target credentials cannot alias model credentials or infrastructure environment names.',
    );
  }
  if (value.id && observerIds.has(value.id)) {
    throw secretChanged('Use a separate secret for target credentials and scenario observation.');
  }
  return value;
};

// Only the MCP header variable may take an OAuth token; every other reference stays static.
const takesOAuthToken = (evaluation: EvalConfig, name: string, row: SecretRow) =>
  row.auth.type === 'oauth2' &&
  evaluation.interface.kind === 'mcp-http' &&
  evaluation.interface.auth?.key_env === name;

/**
 * An OAuth secret supplies its access token, refreshed first when it is
 * too close to expiry; the rotated tokens are stored by the existing refresh.
 * Every other reference must be a static secret.
 */
const storedSecret = async (source: SecretSource, name: string, row: SecretRow) => {
  if (!source.oauthService || !takesOAuthToken(source.request.evaluation, name, row)) {
    return row.auth.type === 'static'
      ? { secret: source.values.get(row.id), history: [] }
      : undefined;
  }
  const payload = await refreshedOAuth(source.request, source.oauthService, row);
  return { secret: payload.oauth?.access_token, history: payload.history };
};

const targetSecret = async (source: SecretSource, name: string, reference: SecretReference) => {
  const row = source.rows.find(
    (item) => item.id === reference.id && item.revision === reference.revision,
  );
  const resolved = row && (await storedSecret(source, name, row));
  if (!row || !resolved?.secret) {
    throw new ApiError({
      status: 409,
      code: 'SECRET_VALUE_UNAVAILABLE',
      message: 'Bind an available secret value for this trial.',
    });
  }
  return { secret: resolved.secret, history: resolved.history };
};

const resolveTargetEnvironment = async (
  source: SecretSource,
  configured: [string, ConfiguredValue][],
) => {
  const environment: Record<string, string> = {};
  const secrets: string[] = [];
  for (const [name, value] of configured) {
    source.request.signal.throwIfAborted();
    const reference = approvedSecretReference(name, value, source.observerIds);
    const { secret, history } = await targetSecret(source, name, reference);
    environment[name] = secret;
    secrets.push(...secretRedactionValues([secret, ...history]));
  }
  return { environment, secrets };
};

const requireHttpsTarget = (config: ControllerCredentialConfig, evaluation: EvalConfig) => {
  if (evaluation.interface.kind !== 'mcp-http' || config.CONTROLLER_REHEARSAL === '1') {
    return;
  }
  const url = new URL(evaluation.interface.url);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new ControllerOperationError(
      'CONTROLLER_LAUNCH_FAILED',
      'Cloud MCP targets require their public HTTPS endpoint.',
    );
  }
};

/** Resolve only approved target references; credentials and original redaction values stay private. */
export const controllerTargetCredentials = async (
  config: ControllerCredentialConfig,
  request: TargetCredentialRequest,
) => {
  const { scope, evaluation } = request;
  const path = join(request.directory, 'target-credentials.json');
  const hash = canonicalJson(toJsonValue(evaluation)).hash;
  const configured = Object.entries(evaluation.env ?? {}).filter(
    ([name]) =>
      !evalModelAgents(evaluation).some((agent) => evalAgentCredentialEnv(agent) === name),
  );
  const observerIds = new Set(observationSecretReference(evaluation).map(({ id }) => id));
  const rows = configured.length ? await ownedTargetSecrets(request) : [];
  const existing = await optionalControllerFact(path, controllerTargetCredentialsSchema);
  if (existing) {
    return savedTargetCredentials(existing, scope, hash);
  }
  if (config.CONTROLLER_REHEARSAL === '1' && configured.length) {
    throw new InvariantError(
      'Rehearsal target credentials require their separately approved fixture path.',
    );
  }
  const source = await secretSource(config, request, { rows, observerIds });
  const { environment, secrets } = await resolveTargetEnvironment(source, configured);
  requireHttpsTarget(config, evaluation);
  const output = controllerTargetCredentialsSchema.parse({
    scope,
    config_sha256: hash,
    environment,
    candidate_env: configured.map(([name]) => name),
    secrets,
    policy: [],
  });
  await saveControllerFact(path, output);
  return output;
};
