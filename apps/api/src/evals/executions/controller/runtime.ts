import { join } from 'node:path';
import type { Database } from '../../../database/connection.ts';
import { InvariantError, parseJson } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import {
  controllerAgentActivitySchema,
  evalAgentPlans,
  sandboxRoomWaitSeconds,
} from '@malm/eval-contracts';
import type { ControllerScope } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { removePlanLogin } from './plan-login.ts';
import { readControllerSandboxSelection } from './sandbox/selection.ts';
import { runBoundedChild } from './runtime/child.ts';
import { controllerRuntimeLocation } from './runtime/paths.ts';
import { prepareRuntimeAssignment } from './runtime/assignment.ts';
import { prepareRuntimeCredentials } from './runtime/credentials.ts';
import { initializeRuntimeMembers, primaryRuntimeMember } from './runtime/members.ts';
import { withProviderStartDeadline } from './runtime/provider-runtime.ts';
import { watchRuntimeCancellation } from './runtime/cancel-watch.ts';
import { dispatchRuntimeRequest } from './runtime/requests.ts';
import { closeRuntimeSession, openRuntimeSession } from './runtime/session.ts';
import type { RuntimeSession } from './runtime/session.ts';
import { settleRuntime } from './runtime/settlement.ts';
import { observeControllerAgent } from './telemetry.ts';

/** Every attempt's directory is `<execution>/<trial>/<attempt>` under this one in the state directory. */
export const controllerAttemptsDirectory = 'runs';

export const controllerAttemptDirectory = (
  config: ExecutionControllerConfig,
  scope: Pick<ControllerScope, 'execution_id' | 'trial_id' | 'attempt'>,
) =>
  join(
    config.CONTROLLER_STATE_DIRECTORY,
    controllerAttemptsDirectory,
    scope.execution_id,
    scope.trial_id,
    String(scope.attempt),
  );

const memberForActivity = (session: RuntimeSession, harborTrialId: string) =>
  [...session.members.values()].find((member) => member.harborTrialId === harborTrialId);

const observeAgentActivity = (session: RuntimeSession, line: string) => {
  const event = controllerAgentActivitySchema.parse(parseJson(line));
  const member = memberForActivity(session, event.harbor_trial_id);
  if (member) {
    observeControllerAgent(member.scope, event.phase, event.active);
  }
};

/** A provider sandbox has exactly one attempt; a run never shares its sandbox. */
const resolveRuntimeShape = async (pool: Database, scopes: ControllerScope[]) => {
  const [scope] = scopes;
  if (!scope) {
    throw new InvariantError('An owned runtime requires at least one trial.');
  }
  if (scopes.length > 1) {
    throw new InvariantError('A sandbox run holds exactly one attempt.');
  }
  // Read the organization's choice once so a missing selection fails before any launch.
  await readControllerSandboxSelection(pool, scope.org_id);
  return { scope };
};

/** Run the provider runtime child to its exit. */
const runRuntimeChild = async (
  session: RuntimeSession,
  { unit, runtime }: { unit: string; runtime: string },
) => {
  const { config, assignment, cancellation } = session;
  const { framed } = assignment;
  return runBoundedChild(
    config,
    {
      unit,
      directory: runtime,
      entry: 'provider.js',
      local: true as const,
      observe: (line) => {
        observeAgentActivity(session, line);
      },
      invocation: assignment.invocation,
      ...(framed ? { dispatch: (line: string) => dispatchRuntimeRequest(session, line) } : {}),
    },
    cancellation.signal,
  );
};

/** Open the attempt's runtime: its members, provider intent, sealed assignment and socket. */
const openOwnedRuntime = async ({
  config,
  pool,
  store,
  claims,
  scope,
  unit,
  runtime,
  stdio,
  shutdown,
  launchSecretValues,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  store: ObjectStore;
  claims: { scope: ControllerScope }[];
  scope: ControllerScope;
  unit: string;
  runtime: string;
  stdio: boolean;
  shutdown: AbortSignal;
  launchSecretValues: string[];
}) => {
  const members = await initializeRuntimeMembers(
    { config, pool, shutdown, launchSecretValues },
    claims.map(({ scope: owned }) => ({
      scope: owned,
      root: controllerAttemptDirectory(config, owned),
    })),
  );
  const first = primaryRuntimeMember(members, scope);
  const { provider, planLogins } = await prepareRuntimeCredentials({
    config,
    pool,
    scope,
    shutdown,
    member: first,
    // The runtime child configures every trial agent, so it needs each of their plan logins.
    plans: evalAgentPlans(first.work.config.agents.trials),
    launchSecretValues,
  });
  const assignment = await prepareRuntimeAssignment({
    config,
    store,
    shutdown,
    scope,
    members,
    first,
    unit,
    runtime,
    stdio,
    provider,
    planLogins,
  });
  const session = openRuntimeSession({
    config,
    pool,
    scope,
    members,
    assignment,
    shutdown,
    provider,
  });
  return { session, first };
};

/** A sealed Harbor run holds one attempt and drives it through the provider runtime. */
export const runControllerTrials = async ({
  config,
  pool,
  store,
  claims,
  shutdown,
  stdio,
  launchSecretValues = [],
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  store: ObjectStore;
  claims: { scope: ControllerScope }[];
  shutdown: AbortSignal;
  stdio: boolean;
  launchSecretValues?: string[];
}) => {
  const { scope } = await resolveRuntimeShape(
    pool,
    claims.map((claim) => claim.scope),
  );
  const { unit, directory: runtime } = controllerRuntimeLocation(
    config.CONTROLLER_STATE_DIRECTORY,
    scope,
  );
  try {
    const { session } = await openOwnedRuntime({
      config,
      pool,
      store,
      claims,
      scope,
      unit,
      runtime,
      stdio,
      shutdown,
      launchSecretValues,
    });
    try {
      session.cancellation.signal.throwIfAborted();
      void watchRuntimeCancellation(session);
      const child = await withProviderStartDeadline(
        session,
        runRuntimeChild(session, { unit, runtime }),
        config.CONTROLLER_PROVIDER_START_TIMEOUT_SEC + sandboxRoomWaitSeconds,
      );
      session.abort();
      await Promise.allSettled(session.handlers);
      await settleRuntime(session, child);
    } finally {
      await closeRuntimeSession(session, undefined);
    }
  } finally {
    // Only the child reads the staged file; capture redacts with the recorded values.
    await removePlanLogin(controllerAttemptDirectory(config, scope));
  }
};
