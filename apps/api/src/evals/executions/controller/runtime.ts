import { join } from 'node:path';
import type { Database } from '../../../database/connection.ts';
import { dockerSandboxProvider, kubernetesSandboxProvider, parseJson } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import { controllerAgentActivitySchema, controllerRuntimeGroupSchema } from '@malm/eval-contracts';
import type { ControllerScope } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { controllerKubernetesWork } from './config.kubernetes.ts';
import { ControllerOperationError } from './diagnostics.ts';
import { readControllerSandboxSelection } from './sandbox/selection.ts';
import { runBoundedChild } from './runtime/child.ts';
import { controllerRuntimeLocation } from './runtime/paths.ts';
import { placeComputeRuntime } from './runtime/compute-placement.ts';
import { stageComputeInputs } from './runtime/compute-inputs.ts';
import { prepareRuntimeAssignment } from './runtime/assignment.ts';
import { stagePlanLogin } from './plan-login.ts';
import { initializeRuntimeMembers, primaryRuntimeMember } from './runtime/members.ts';
import type { RuntimeMember } from './runtime/members.ts';
import { startLeaseHeartbeats } from './runtime/member-lease.ts';
import { prepareProviderRuntime, withProviderStartDeadline } from './runtime/provider-runtime.ts';
import { dispatchRuntimeRequest } from './runtime/requests.ts';
import { closeRuntimeSession, openRuntimeSession } from './runtime/session.ts';
import type { ProviderRuntime, RuntimeSession } from './runtime/session.ts';
import { settleRuntime } from './runtime/settlement.ts';
import { listenRuntimeSocket } from './runtime/socket.ts';
import { observeControllerAgent } from './telemetry.ts';

export const controllerAttemptDirectory = (
  config: ExecutionControllerConfig,
  scope: Pick<ControllerScope, 'execution_id' | 'trial_id' | 'attempt'>,
) =>
  join(
    config.CONTROLLER_STATE_DIRECTORY,
    'runs',
    scope.execution_id,
    scope.trial_id,
    String(scope.attempt),
  );

const trialPodName = (harborTrialId: string) => 'trial-' + harborTrialId.replaceAll('-', '');

const memberForActivity = (session: RuntimeSession, harborTrialId: string) =>
  [...session.members.values()].find((member) => {
    const granted = member.granted;
    return (
      member.harborTrialId === harborTrialId ||
      (granted !== undefined &&
        'placement' in granted &&
        granted.placement.intent.pod_name === trialPodName(harborTrialId))
    );
  });

const observeAgentActivity = (session: RuntimeSession, line: string) => {
  const event = controllerAgentActivitySchema.parse(parseJson(line));
  const member = memberForActivity(session, event.harbor_trial_id);
  if (member) {
    observeControllerAgent(member.scope, event.phase, event.active);
  }
};

/** Place and stage the shared compute pod when this install uses Kubernetes compute. */
const placeSharedCompute = async (session: RuntimeSession, diskMiB: number) => {
  const { config, scope, group, assignment, cancellation } = session;
  const { computeImage, inputs } = assignment;
  if (!computeImage) {
    return;
  }
  session.compute = await placeComputeRuntime(config, {
    scope,
    ...(group ? { group } : {}),
    image: computeImage,
    diskMiB,
    signal: cancellation.signal,
    waitForPlacement: session.waitForPlacement,
  });
  cancellation.signal.throwIfAborted();
  if (inputs) {
    await stageComputeInputs(
      config,
      { allocation: session.compute, directory: inputs },
      cancellation.signal,
    );
  }
};

/** Place the shared compute pod when configured, then run the runtime child to its exit. */
const runRuntimeChild = async (
  session: RuntimeSession,
  { unit, runtime, diskMiB }: { unit: string; runtime: string; diskMiB: number },
) => {
  const { config, assignment, cancellation, provider } = session;
  const { framed } = assignment;
  if (!provider) {
    await placeSharedCompute(session, diskMiB);
  }
  const { compute } = session;
  return runBoundedChild(
    config,
    {
      unit,
      directory: runtime,
      entry: provider ? 'provider.js' : 'kubernetes.js',
      ...(provider ? { local: true as const } : {}),
      observe: (line) => {
        observeAgentActivity(session, line);
      },
      invocation: assignment.invocation,
      ...(framed ? { dispatch: (line: string) => dispatchRuntimeRequest(session, line) } : {}),
      ...(compute ? { compute } : {}),
    },
    cancellation.signal,
  );
};

/** The organization's sandbox choice decides whether this run places pods or drives a provider. */
const resolveRuntimeShape = async (
  config: ExecutionControllerConfig,
  pool: Database,
  scopes: ControllerScope[],
) => {
  const [scope] = scopes;
  if (!scope) {
    throw new Error('An owned runtime requires at least one trial.');
  }
  const selection = await readControllerSandboxSelection(pool, scope.org_id);
  const providerExecution = selection.provider !== kubernetesSandboxProvider;
  if (providerExecution && scopes.length > 1) {
    throw new Error('A provider sandbox run holds exactly one attempt.');
  }
  if (!providerExecution && !controllerKubernetesWork(config)) {
    throw new ControllerOperationError(
      'SANDBOX_FEATURE_UNSUPPORTED',
      'This controller has no Kubernetes compute image, so it cannot run a Kubernetes sandbox; choose Docker or a provider with malm sandboxes use.',
    );
  }
  return { scope, providerExecution };
};

/** A provider launch is bounded; a Kubernetes runtime keeps its own placement deadline. */
const startRuntimeChild = (
  session: RuntimeSession,
  {
    unit,
    runtime,
    diskMiB,
    provider,
  }: { unit: string; runtime: string; diskMiB: number; provider: boolean },
) => {
  const work = runRuntimeChild(session, { unit, runtime, diskMiB });
  return provider
    ? withProviderStartDeadline(session, work, session.config.CONTROLLER_PROVIDER_START_TIMEOUT_SEC)
    : work;
};

/** Open the attempt's runtime: its members, provider intent, sealed assignment and socket. */
/**
 * A local Docker trial uploads the CLI's plan login; a missing file fails the
 * attempt before Harbor's child can start any sandbox.
 */
const deliveredPlanLogin = async (
  first: RuntimeMember,
  provider: ProviderRuntime | undefined,
  scope: ControllerScope,
) =>
  first.work.plan && provider?.name === dockerSandboxProvider
    ? {
        plan: first.work.plan,
        file: await stagePlanLogin({
          plan: first.work.plan,
          executionId: scope.execution_id,
          directory: join(first.root, 'plan-login'),
        }),
      }
    : undefined;

const openOwnedRuntime = async ({
  config,
  pool,
  store,
  claims,
  scope,
  group,
  unit,
  runtime,
  stdio,
  shutdown,
  waitForPlacement,
  providerExecution,
  launchSecretValues,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  store: ObjectStore;
  claims: { scope: ControllerScope; claimedAt: number }[];
  scope: ControllerScope;
  group: ControllerScope[] | undefined;
  unit: string;
  runtime: string;
  stdio: boolean;
  shutdown: AbortSignal;
  waitForPlacement: (pod: string, signal: AbortSignal) => Promise<void>;
  providerExecution: boolean;
  launchSecretValues: string[];
}) => {
  const members = await initializeRuntimeMembers(
    { config, pool, shutdown, group, launchSecretValues },
    claims.map(({ scope: owned, claimedAt }) => ({
      scope: owned,
      claimedAt,
      root: controllerAttemptDirectory(config, owned),
    })),
  );
  const first = primaryRuntimeMember(members, scope);
  const provider = providerExecution
    ? await prepareProviderRuntime({
        config,
        pool,
        scope,
        shutdown,
        member: first,
        launchSecretValues,
      })
    : undefined;
  const planLogin = await deliveredPlanLogin(first, provider, scope);
  const assignment = await prepareRuntimeAssignment({
    config,
    store,
    shutdown,
    scope,
    group,
    members,
    first,
    unit,
    runtime,
    stdio,
    ...(provider ? { provider } : {}),
    ...(planLogin ? { planLogin } : {}),
  });
  const session = openRuntimeSession({
    config,
    pool,
    scope,
    group,
    members,
    assignment,
    waitForPlacement,
    shutdown,
    ...(provider ? { provider } : {}),
  });
  const socket = assignment.framed
    ? undefined
    : await listenRuntimeSocket(session, assignment.socketPath);
  return { session, socket, first, provider, memberCount: members.size };
};

/** A sealed Harbor run shares setup. Placement, credentials and recovery stay per attempt. */
export const runControllerTrials = async ({
  config,
  pool,
  store,
  claims,
  shutdown,
  waitForPlacement,
  stdio,
  launchSecretValues = [],
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  store: ObjectStore;
  claims: { scope: ControllerScope; claimedAt: number }[];
  shutdown: AbortSignal;
  waitForPlacement: (pod: string, signal: AbortSignal) => Promise<void>;
  stdio: boolean;
  launchSecretValues?: string[];
}) => {
  const scopes = claims.map((claim) => claim.scope);
  const { scope, providerExecution } = await resolveRuntimeShape(config, pool, scopes);
  const group = scopes.length > 1 ? controllerRuntimeGroupSchema.parse(scopes) : undefined;
  const { unit, directory: runtime } = controllerRuntimeLocation(
    config.CONTROLLER_STATE_DIRECTORY,
    scope,
    group,
  );
  const { session, socket, first, provider, memberCount } = await openOwnedRuntime({
    config,
    pool,
    store,
    claims,
    scope,
    group,
    unit,
    runtime,
    stdio,
    shutdown,
    waitForPlacement,
    providerExecution,
    launchSecretValues,
  });
  try {
    startLeaseHeartbeats(session);
    session.cancellation.signal.throwIfAborted();
    const diskMiB = first.work.resources.disk_mib * memberCount;
    const child = await startRuntimeChild(session, {
      unit,
      runtime,
      diskMiB,
      provider: provider !== undefined,
    });
    session.abort();
    await Promise.allSettled(session.handlers);
    await settleRuntime(session, child);
  } finally {
    await closeRuntimeSession(session, socket);
  }
};
