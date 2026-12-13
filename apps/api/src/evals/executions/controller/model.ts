import { createHmac, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import type { ControllerScope, EvalAgent } from '@malm/eval-contracts';
import type { Database } from '../../../database/connection.ts';
import { rehearsalModelFixture } from './config.schema.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { optionalControllerFact, saveControllerFact } from './state.ts';
import { controllerTargetRedactionValues } from './credentials.ts';
import {
  controllerTargetCredentialsSchema,
  controllerModelNonceFactSchema,
} from './credentials.schema.ts';
import { controllerModelSecret, modelProviderOrigin } from './model-secret.ts';

type Owner = {
  org_id: string;
  execution_id?: string;
  request_id?: string;
  controller_id?: string;
  controller_epoch?: number;
  trial_id?: string;
  attempt?: number;
  purpose?: string;
  credential_policy?: unknown;
};

export const groupedRehearsalNonce = (seed: string, scope: ControllerScope) =>
  createHmac('sha256', seed)
    .update(canonicalJson(toJsonValue(scope)).bytes)
    .digest('base64url');

/** Grouped rehearsal attempts each redact their own nonce derived from the fixture key. */
const rehearsalRedactionKey = (
  config: ExecutionControllerConfig,
  groupedRehearsalScope?: ControllerScope,
) => {
  const fixtureKey = config.CONTROLLER_REHEARSAL_MODEL_KEY;
  return fixtureKey && groupedRehearsalScope
    ? groupedRehearsalNonce(fixtureKey, groupedRehearsalScope)
    : fixtureKey;
};

export const readControllerCaptureSecrets = async (
  config: ExecutionControllerConfig,
  directory: string,
  groupedRehearsalScope?: ControllerScope,
) => {
  const fact = await optionalControllerFact(
    join(directory, 'model-nonce.json'),
    controllerModelNonceFactSchema,
  );
  const targets = await optionalControllerFact(
    join(directory, 'target-credentials.json'),
    controllerTargetCredentialsSchema,
  );
  const rehearsalKey = rehearsalRedactionKey(config, groupedRehearsalScope);
  const grant = fact?.nonce;
  const durable = targets ? controllerTargetRedactionValues(targets) : [];
  if (!grant && rehearsalKey) {
    durable.unshift(rehearsalKey);
  }
  if (!grant && !durable.length) {
    throw new Error('Original model redaction material is unavailable; retain private evidence.');
  }
  return { grant, durable };
};

type ModelCredentialRequest = {
  config: ExecutionControllerConfig;
  pool: Database;
  owner: Owner;
  agent: EvalAgent;
  directory: string;
  existingOnly?: boolean;
  planAuth?: boolean;
};

const rehearsalModelCredential = (config: ExecutionControllerConfig) => {
  if (!config.CONTROLLER_REHEARSAL_MODEL_URL || !config.CONTROLLER_REHEARSAL_MODEL_KEY) {
    throw new Error('Rehearsal model configuration is unavailable.');
  }
  return {
    base_url: config.CONTROLLER_REHEARSAL_MODEL_URL.replace(/\/$/u, ''),
    nonce: config.CONTROLLER_REHEARSAL_MODEL_KEY,
    network: {},
  };
};

/**
 * A plan agent sends a placeholder that the controller's plan token replaces; it
 * has no provider key, so it only needs a per-attempt dummy value to redact.
 */
const planModelNonce = async (directory: string) => {
  const path = join(directory, 'model-nonce.json');
  const fact = await optionalControllerFact(path, controllerModelNonceFactSchema);
  if (fact) {
    return fact.nonce;
  }
  const nonce = randomBytes(32).toString('base64url');
  await saveControllerFact(path, { nonce });
  return nonce;
};

/**
 * The single function the controller calls for a model credential. It reads the
 * organization's `model` secret named after the agent's provider instead of a
 * gateway grant; absent or disabled secrets refuse the run.
 */
export const controllerModelCredential = async (request: ModelCredentialRequest) => {
  if (rehearsalModelFixture(request.config)) {
    return rehearsalModelCredential(request.config);
  }
  if (request.planAuth) {
    return {
      base_url: modelProviderOrigin.anthropic,
      nonce: await planModelNonce(request.directory),
      network: {},
    };
  }
  const secret = await controllerModelSecret({
    pool: request.pool,
    keysFile: request.config.CONNECTION_KEYS_FILE,
    orgId: request.owner.org_id,
    agent: request.agent,
  });
  const path = join(request.directory, 'model-nonce.json');
  const fact = await optionalControllerFact(path, controllerModelNonceFactSchema);
  if (fact && fact.nonce !== secret.value) {
    throw new Error('The original model secret changed; retain its evidence without replacement.');
  }
  if (!fact) {
    await saveControllerFact(path, { nonce: secret.value });
  }
  return { base_url: modelProviderOrigin[secret.provider], nonce: secret.value, network: {} };
};
