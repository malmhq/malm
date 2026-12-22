import { createHash, createHmac } from 'node:crypto';
import { join } from 'node:path';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import type { ControllerScope, EvalAgent } from '@malm/eval-contracts';
import { evalAgentPlan } from '@malm/eval-contracts';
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
    throw new InvariantError(
      'Original model redaction material is unavailable; retain private evidence.',
    );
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
};

/** The owner as a trial claim; an owner that is not a trial reads active secrets only. */
const runningOwner = ({ config, owner }: ModelCredentialRequest) => {
  const { execution_id, request_id, trial_id, attempt } = owner;
  return execution_id && request_id && trial_id && attempt
    ? { config, trial: { execution_id, request_id, trial_id, attempt } }
    : undefined;
};

const rehearsalModelCredential = (config: ExecutionControllerConfig) => {
  if (!config.CONTROLLER_REHEARSAL_MODEL_URL || !config.CONTROLLER_REHEARSAL_MODEL_KEY) {
    throw new InvariantError('Rehearsal model configuration is unavailable.');
  }
  return {
    base_url: config.CONTROLLER_REHEARSAL_MODEL_URL.replace(/\/$/u, ''),
    nonce: config.CONTROLLER_REHEARSAL_MODEL_KEY,
  };
};

/**
 * A per-attempt placeholder the runtime contract requires (43 base64url
 * characters, unique per attempt). It is derived from the owner, so a retry or a
 * restarted controller keeps the same value without storing a provider key.
 */
const modelNonce = (owner: Owner) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        owner.org_id,
        owner.execution_id,
        owner.request_id,
        owner.trial_id,
        owner.attempt,
        owner.purpose,
      ]),
    )
    .digest('base64url');

const storedModelNonce = async (request: ModelCredentialRequest, nonce: string) => {
  const path = join(request.directory, 'model-nonce.json');
  const fact = await optionalControllerFact(path, controllerModelNonceFactSchema);
  if (fact) {
    if (fact.nonce !== nonce) {
      throw new InvariantError('The original model binding changed; retain its evidence.');
    }
    return;
  }
  if (request.existingOnly) {
    throw new InvariantError('Original model binding is unavailable; retain its evidence.');
  }
  await saveControllerFact(path, { nonce });
};

/**
 * The single function the controller calls for a model credential. It reads the
 * organization's `model` secret named after the agent's provider, so an absent
 * or disabled secret refuses the run. An agent that names a plan login in
 * eval.json skips the provider secret; every API-key agent keeps its route.
 */
export const controllerModelCredential = async (request: ModelCredentialRequest) => {
  if (rehearsalModelFixture(request.config)) {
    return rehearsalModelCredential(request.config);
  }
  const secret = evalAgentPlan(request.agent)
    ? undefined
    : await controllerModelSecret({
        pool: request.pool,
        keysFile: request.config.SECRET_KEYS_FILE,
        orgId: request.owner.org_id,
        agent: request.agent,
        running: runningOwner(request),
      });
  const nonce = modelNonce(request.owner);
  await storedModelNonce(request, nonce);
  return {
    base_url:
      request.config.CONTROLLER_LOCAL_MODEL_URL ??
      (secret ? modelProviderOrigin[secret.provider] : modelProviderOrigin.anthropic),
    nonce,
  };
};
