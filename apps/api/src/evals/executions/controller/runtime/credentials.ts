import { glob, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { planLoginSecrets } from '@malm/contracts';
import type { Database } from '../../../../database/connection.ts';
import type { ControllerScope, PlanAuth } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import {
  deliveredPlanLogin,
  planLoginDirectory,
  removePlanLogin,
  type PlanLoginSource,
} from '../plan-login.ts';
import { prepareProviderRuntime, recordDeliveredModelKey } from './provider-runtime.ts';
import type { RuntimeMember } from './members.ts';

/** The credentials a runtime starts with: its provider intent and any delivered plan logins. */
export const prepareRuntimeCredentials = async ({
  config,
  pool,
  scope,
  shutdown,
  member,
  plans,
  launchSecretValues,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  scope: ControllerScope;
  shutdown: AbortSignal;
  member: RuntimeMember;
  /** The distinct plan logins the runtime's members run on. */
  plans: PlanAuth[];
  launchSecretValues: string[];
}) => {
  const provider = await prepareProviderRuntime({
    config,
    pool,
    scope,
    shutdown,
    member,
    launchSecretValues,
  });
  const planLogins = await deliverPlanLogins({
    plans,
    source: {
      pool,
      keysFile: config.SECRET_KEYS_FILE,
      orgId: scope.org_id,
      running: { config, trial: scope },
    },
    root: member.root,
    launchSecretValues,
  });
  return { provider, planLogins };
};

/** Stage each plan login the sandboxes receive, and register it for redaction by value. */
export const deliverPlanLogins = async ({
  plans,
  source,
  root,
  launchSecretValues,
}: {
  plans: PlanAuth[];
  source: PlanLoginSource;
  root: string;
  launchSecretValues: string[];
}) => {
  const planLogins = [];
  for (const plan of plans) {
    const login = await deliveredPlanLogin({
      plan,
      ...source,
      directory: planLoginDirectory(root),
    });
    // The sandbox's agent can read the login. Launch failures redact it here, and capture and
    // settlement redact it from the facts recorded beside the attempt; each credential field counts.
    const value = (await readFile(login.file, 'utf8')).trim();
    for (const secret of planLoginSecrets(value)) {
      launchSecretValues.push(secret);
      await recordDeliveredModelKey(root, secret, true);
    }
    planLogins.push(login);
  }
  return planLogins;
};

/**
 * Delete every credential an ended attempt was delivered. Capture redacts with the recorded
 * values, so call this only once the attempt can no longer be captured.
 */
export const removeDeliveredCredentials = async (root: string) => {
  await removePlanLogin(root);
  for await (const name of glob('delivered-model-key-*', { cwd: root })) {
    await rm(join(root, name), { force: true });
  }
};

/**
 * Delete what a crashed controller left, before any job starts. Nothing reads it again: an attempt
 * this controller still holds reruns from an empty directory, and any other has already ended.
 */
export const removeLeftoverCredentials = async (stateDirectory: string, attempts: string) => {
  const work = [join('saved', '*', '*'), join('analyses', '*')];
  for await (const path of glob(work.map(planLoginDirectory), { cwd: stateDirectory })) {
    await rm(join(stateDirectory, path), { recursive: true, force: true });
  }
  for await (const path of glob(attempts, { cwd: stateDirectory })) {
    await removeDeliveredCredentials(join(stateDirectory, path));
  }
};
