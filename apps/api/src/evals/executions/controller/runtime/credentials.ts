import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { planLoginSecrets } from '@malm/contracts';
import type { Database } from '../../../../database/connection.ts';
import type { ControllerScope, PlanAuth } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { deliveredPlanLogin } from '../plan-login.ts';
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
      directory: join(root, 'plan-login'),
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
