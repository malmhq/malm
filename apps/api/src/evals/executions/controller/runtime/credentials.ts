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
      provider: provider.name,
      executionId: scope.execution_id,
      directory: join(member.root, 'plan-login'),
    });
    if (login) {
      planLogins.push(login);
    }
  }
  return { provider, planLogins };
};
