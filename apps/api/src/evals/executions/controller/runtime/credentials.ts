import { join } from 'node:path';
import type { Database } from '../../../../database/connection.ts';
import type { ControllerScope } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { deliveredPlanLogin } from '../plan-login.ts';
import { prepareProviderRuntime } from './provider-runtime.ts';
import type { RuntimeMember } from './members.ts';

/** The credentials a runtime starts with: its provider intent and any delivered plan login. */
export const prepareRuntimeCredentials = async ({
  config,
  pool,
  scope,
  shutdown,
  member,
  providerExecution,
  launchSecretValues,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  scope: ControllerScope;
  shutdown: AbortSignal;
  member: RuntimeMember;
  providerExecution: boolean;
  launchSecretValues: string[];
}) => {
  const provider = providerExecution
    ? await prepareProviderRuntime({
        config,
        pool,
        scope,
        shutdown,
        member,
        launchSecretValues,
      })
    : undefined;
  const planLogin = await deliveredPlanLogin({
    plan: member.work.plan,
    provider: provider?.name,
    executionId: scope.execution_id,
    directory: join(member.root, 'plan-login'),
  });
  return { provider, planLogin };
};
