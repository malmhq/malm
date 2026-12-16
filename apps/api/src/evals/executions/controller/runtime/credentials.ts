import { glob, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { planLoginSecrets } from '@malm/contracts';
import type { Database } from '../../../../database/connection.ts';
import type { ControllerScope, PlanAuth } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { deliveredPlanLogin, planLoginDirectory, removePlanLogin } from '../plan-login.ts';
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
    executionId: scope.execution_id,
    root: member.root,
    launchSecretValues,
  });
  return { provider, planLogins };
};

/** Stage each plan login the sandboxes receive, and register it for redaction by value. */
export const deliverPlanLogins = async ({
  plans,
  executionId,
  root,
  launchSecretValues,
}: {
  plans: PlanAuth[];
  executionId: string;
  root: string;
  launchSecretValues: string[];
}) => {
  const planLogins = [];
  for (const plan of plans) {
    const login = await deliveredPlanLogin({
      plan,
      executionId,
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

/** The attempt's runtime ended but its release is not recorded, so a capture may still read its keys. */
const mayBeCaptured = async (root: string) => {
  const names = await readdir(root);
  return names.includes('outcome.json') && !names.includes('capture-released.json');
};

/**
 * Delete what a crashed controller left, before any job starts. Only a running child reads a
 * staged login, so each one goes; an attempt that may still be captured keeps its recorded keys.
 */
export const removeLeftoverCredentials = async (stateDirectory: string, attempts: string) => {
  const work = [attempts, join('saved', '*', '*'), join('analyses', '*')];
  for await (const path of glob(work.map(planLoginDirectory), { cwd: stateDirectory })) {
    await rm(join(stateDirectory, path), { recursive: true, force: true });
  }
  for await (const path of glob(attempts, { cwd: stateDirectory })) {
    const root = join(stateDirectory, path);
    if (!(await mayBeCaptured(root))) {
      await removeDeliveredCredentials(root);
    }
  }
};
