import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Database } from '../../../../database/connection.ts';
import type { ControllerScope, PlanAuth } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { deliveredPlanLogin } from '../plan-login.ts';
import { prepareProviderRuntime } from './provider-runtime.ts';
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
  const planLogins = [];
  for (const plan of plans) {
    const login = await deliveredPlanLogin({
      plan,
      executionId: scope.execution_id,
      directory: join(member.root, 'plan-login'),
    });
    // The sandbox's agent can read the login, so redact its value from every recorded output.
    launchSecretValues.push((await readFile(login.file, 'utf8')).trim());
    planLogins.push(login);
  }
  return { provider, planLogins };
};
