import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Database } from '../../../../database/connection.ts';
import type { SandboxSelection } from '@malm/contracts';
import { evalAgentDelivery, evalAgentPlan } from '@malm/eval-contracts';
import type { ControllerScope, EvalAgent, EvalConfig } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import { controllerModelSecret, modelProxyRule } from '../model-secret.ts';
import { ensureProviderModelSecret } from '../sandbox/model-secret.ts';
import { readControllerSandboxSelection } from '../sandbox/selection.ts';
import { readControllerFact, saveControllerFact } from '../state.ts';
import { controllerDeliveredKeyFactSchema as deliveredKeyFactSchema } from '../credentials.schema.ts';
import {
  providerKeyPath,
  readSandboxCredentials,
  sandboxProviderProfile,
  writeProviderKeyFile,
} from '../sandbox/provider-profile.ts';
import {
  reservedSandboxEnvironment,
  sandboxEnvironmentHint,
  sandboxEnvironmentMessage,
} from '../../sandbox-environment.ts';
import type { RuntimeMember } from './members.ts';
import { prepareProviderLaunch } from './provider.ts';
import type { ProviderRuntime, RuntimeSession } from './session.ts';

/**
 * The provider's proxy needs its own copy of the model key, named opaquely and pushed
 * once per model-secret revision. The sandbox only ever holds a placeholder.
 */
const providerModelRule = async ({
  config,
  pool,
  scope,
  member,
  sandbox,
  providerCredentials,
  signal,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  scope: ControllerScope;
  member: RuntimeMember;
  sandbox: SandboxSelection;
  providerCredentials: Record<string, string>;
  signal: AbortSignal;
}): Promise<ProviderRuntime['modelSecret']> => {
  const secret = await controllerModelSecret({
    pool,
    keysFile: config.SECRET_KEYS_FILE,
    orgId: scope.org_id,
    agent: member.agent,
  });
  const name = await ensureProviderModelSecret({
    config,
    orgId: scope.org_id,
    sandbox,
    secret,
    providerCredentials,
    signal,
  });
  return { name, ...modelProxyRule(secret.provider) };
};

/**
 * A delivered API key travels in the trial's credential variable, because the sandbox
 * has no proxy to swap a placeholder for it.
 * The value is redacted from every recorded output like a trial secret.
 */
export const deliveredModelKey = async ({
  config,
  pool,
  scope,
  agent,
  delivery,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  scope: Pick<ControllerScope, 'org_id'>;
  agent: EvalAgent;
  delivery: 'proxy' | 'delivered';
}) => {
  if (delivery !== 'delivered') {
    return '';
  }
  // A plan agent carries its own login; every API-key agent still needs its key.
  if (evalAgentPlan(agent)) {
    return '';
  }
  const secret = await controllerModelSecret({
    pool,
    keysFile: config.SECRET_KEYS_FILE,
    orgId: scope.org_id,
    agent,
  });
  return secret.value;
};

const deliveredKeyFile = /^delivered-model-key-[0-9a-f]{64}\.json$/u;

/**
 * The key or plan login a delivered sandbox received stays on the controller's private disk with the
 * attempt, so capture redacts what the container held even after the organization's
 * secret is rotated or deleted. A retry with a rotated key adds a second file.
 */
export const recordDeliveredModelKey = async (root: string, key: string, ephemeral = false) => {
  if (key) {
    const name = `delivered-model-key-${createHash('sha256').update(key).digest('hex')}.json`;
    await saveControllerFact(join(root, name), ephemeral ? { key, ephemeral } : { key });
  }
};

/**
 * Every key or plan login value the attempt's sandboxes were launched with; empty when none was
 * delivered. A plan login is ephemeral: the controller staged it from the CLI's own file, so no
 * organization secret backs it and the publisher accepts it by provenance, as it does the nonce.
 */
export const readDeliveredSecrets = async (root: string) => {
  const names = (await readdir(root)).filter((name) => deliveredKeyFile.test(name));
  const facts = await Promise.all(
    names.map((name) => readControllerFact(join(root, name), deliveredKeyFactSchema)),
  );
  return {
    secrets: facts.map(({ key }) => key),
    ephemeral: facts.flatMap(({ key, ephemeral }) => (ephemeral ? [key] : [])),
  };
};

/** The selection may have changed since admission; refuse before any credential is read. */
export const requireUnreservedEnvironment = (
  provider: SandboxSelection['provider'],
  config: EvalConfig,
) => {
  const [reserved] = reservedSandboxEnvironment(provider, config);
  if (reserved) {
    throw new ControllerOperationError(
      'SANDBOX_ENV_RESERVED',
      sandboxEnvironmentMessage(provider, reserved),
      { hint: sandboxEnvironmentHint(reserved) },
    );
  }
};

/**
 * A provider run holds exactly one attempt and records its intent before Harbor may
 * create anything. The variables are read here, written root-only for the helper, and kept in
 * this process; it never enters a stored record.
 */
export const prepareProviderRuntime = async ({
  config,
  pool,
  scope,
  shutdown,
  member,
  launchSecretValues,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  scope: ControllerScope;
  shutdown: AbortSignal;
  member: RuntimeMember;
  launchSecretValues: string[];
}): Promise<ProviderRuntime> => {
  const selection = await readControllerSandboxSelection(pool, scope.org_id);
  requireUnreservedEnvironment(selection.provider, member.work.config);
  const profile = sandboxProviderProfile(selection.provider);
  // One rule for every credential: a plan login is delivered; an API key uses the proxy if there is one.
  const delivery = evalAgentDelivery(member.agent, { headerProxy: profile.keepsKeyOut });
  const credentials = await readSandboxCredentials({
    config,
    pool,
    orgId: scope.org_id,
    selection,
  });
  const hasCredentials = Object.keys(credentials).length > 0;
  const modelSecret =
    delivery === 'proxy' && hasCredentials
      ? await providerModelRule({
          config,
          pool,
          scope,
          member,
          sandbox: selection,
          providerCredentials: credentials,
          signal: shutdown,
        })
      : undefined;
  const delivered = await deliveredModelKey({
    config,
    pool,
    scope,
    agent: member.agent,
    delivery,
  });
  // Both keys enter the runtime child's environment, so redact them from any exit.
  launchSecretValues.push(
    ...[...Object.values(credentials), delivered].filter((value) => value !== ''),
  );
  await recordDeliveredModelKey(member.root, delivered);
  const keyFile = hasCredentials ? providerKeyPath(member.root) : undefined;
  const launch = await prepareProviderLaunch({
    config,
    pool,
    scope,
    root: member.root,
    signal: shutdown,
    provider: selection.provider,
    keyFile,
    work: member.work,
  });
  if (hasCredentials) {
    // The intent names the path first, so a crash never leaves an unreferenced key.
    await writeProviderKeyFile(member.root, credentials);
  }
  member.launch = launch;
  return {
    name: selection.provider,
    environment: profile.environment,
    credentials,
    labels: launch.intent.labels,
    ...(modelSecret ? { modelSecret } : {}),
    ...(delivered ? { deliveredModelKey: delivered } : {}),
  };
};

/** A provider that never starts a sandbox fails with its own code instead of a silent wait. */
export const withProviderStartDeadline = <T>(
  session: RuntimeSession,
  work: Promise<T>,
  timeoutSec: number,
): Promise<T> =>
  new Promise((resolve, reject) => {
    const expire = () => {
      const timeout = new ControllerOperationError(
        'SANDBOX_START_TIMEOUT',
        'The sandbox provider did not start a sandbox in time, so the launch was stopped.',
      );
      session.fail(timeout);
      reject(timeout);
    };
    const timer = setTimeout(expire, timeoutSec * 1000);
    session.providerStarted = () => {
      clearTimeout(timer);
    };
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
