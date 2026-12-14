import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Database } from '../../../../database/connection.ts';
import { dockerSandboxProvider } from '@malm/contracts';
import {
  evalAgentPlan,
  evalAgentPlans,
  evalModelAgents,
  planDisplayName,
} from '@malm/eval-contracts';
import type { ControllerScope, EvalAgent, PlanAuth } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import { controllerModelSecret, modelProxyRule } from '../model-secret.ts';
import { ensureProviderModelSecret } from '../sandbox/model-secret.ts';
import { readControllerSandboxSelection } from '../sandbox/selection.ts';
import { readControllerFact, saveControllerFact } from '../state.ts';
import { controllerDeliveredKeyFactSchema as deliveredKeyFactSchema } from '../credentials.schema.ts';
import {
  providerKeyPath,
  readSandboxProviderKey,
  sandboxProviderProfile,
  writeProviderKeyFile,
} from '../sandbox/provider-profile.ts';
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
  provider,
  providerKey,
  signal,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  scope: ControllerScope;
  member: RuntimeMember;
  provider: string;
  providerKey: string;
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
    provider,
    secret,
    providerKey,
    signal,
  });
  return { name, ...modelProxyRule(secret.provider) };
};

/**
 * A provider's proxy owns the model credential, so a plan login has nowhere to go.
 * Refuse it here, before any sandbox starts, with the API-key recovery step.
 */
export const requireProviderPlanSupport = (provider: string, plans: readonly PlanAuth[]) => {
  const [plan] = plans;
  if (!plan || provider === dockerSandboxProvider) {
    return;
  }
  throw new ControllerOperationError(
    'SANDBOX_FEATURE_UNSUPPORTED',
    `A ${planDisplayName(plan)} plan run needs the local Docker sandbox; a provider run is not supported yet.`,
    {
      hint: `Plan logins work on the local Docker sandbox only. Set the agent's auth to an API key in eval.json and add a model secret with malm secrets add ${plan === 'claude-plan' ? 'anthropic' : 'openai'} --use model, then run the evaluation again.`,
    },
  );
};

/**
 * A delivered sandbox has no proxy to swap a placeholder for the real key, so the
 * organization's model secret itself travels in the trial's credential variable.
 * The value is redacted from every recorded output like a trial secret.
 */
export const deliveredModelKey = async ({
  config,
  pool,
  scope,
  agent,
  modelKey,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  scope: Pick<ControllerScope, 'org_id'>;
  agent: EvalAgent;
  modelKey: string;
}) => {
  if (modelKey !== 'delivered') {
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
 * The key a delivered sandbox received stays on the controller's private disk with the
 * attempt, so capture redacts what the container held even after the organization's
 * secret is rotated or deleted. A retry with a rotated key adds a second file.
 */
const recordDeliveredModelKey = async (root: string, key: string) => {
  if (key) {
    const name = `delivered-model-key-${createHash('sha256').update(key).digest('hex')}.json`;
    await saveControllerFact(join(root, name), { key });
  }
};

/** Every key the attempt's sandboxes were launched with; empty when none was delivered. */
export const readDeliveredModelKeys = async (root: string) => {
  const names = (await readdir(root)).filter((name) => deliveredKeyFile.test(name));
  return Promise.all(
    names.map(
      async (name) => (await readControllerFact(join(root, name), deliveredKeyFactSchema)).key,
    ),
  );
};

/**
 * A provider run holds exactly one attempt and records its intent before Harbor may
 * create anything. The key is read here, written root-only for the helper, and kept in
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
  const profile = sandboxProviderProfile(selection.provider);
  requireProviderPlanSupport(
    selection.provider,
    evalAgentPlans(evalModelAgents(member.work.config)),
  );
  const key =
    profile.keyEnv === null
      ? ''
      : await readSandboxProviderKey({ config, pool, orgId: scope.org_id, selection });
  const modelSecret =
    profile.modelKey === 'secret' && key
      ? await providerModelRule({
          config,
          pool,
          scope,
          member,
          provider: selection.provider,
          providerKey: key,
          signal: shutdown,
        })
      : undefined;
  const delivered = await deliveredModelKey({
    config,
    pool,
    scope,
    agent: member.agent,
    modelKey: profile.modelKey,
  });
  // Both keys enter the runtime child's environment, so redact them from any exit.
  launchSecretValues.push(...[key, delivered].filter((value) => value !== ''));
  await recordDeliveredModelKey(member.root, delivered);
  const keyFile = key ? providerKeyPath(member.root) : undefined;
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
  if (key) {
    // The intent names the path first, so a crash never leaves an unreferenced key.
    await writeProviderKeyFile(member.root, key);
  }
  member.launch = launch;
  return {
    name: selection.provider,
    environment: profile.environment,
    keyEnv: profile.keyEnv,
    key,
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
