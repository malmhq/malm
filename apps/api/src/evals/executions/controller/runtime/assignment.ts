import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ObjectStore } from '@malm/object-storage';
import {
  assignedExecutionSchema,
  controllerComputeWorkspace,
  controllerProviderRuntimeInvocationSchema,
  controllerRuntimeInvocationSchema,
  createTaskEnforcement,
} from '@malm/eval-contracts';
import type { ControllerScope, EvalAgent, ProviderModelSecret } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { computeNamespace, rehearsalModelFixture } from '../config.schema.ts';
import { controllerChildKubeconfig } from '../control.ts';
import { copyControllerInputs, controllerExecutionRoot } from '../preparation/inputs.ts';
import { reclaimDirectoryFromRuntime } from '../runtime-directory.ts';
import { saveControllerFact } from '../state.ts';
import { computeName } from './compute-placement.ts';
import type { RuntimeMember } from './members.ts';

/** One runtime's shared inputs: its members, the primary attempt and where the runtime lives. */
export type RuntimePlan = {
  config: ExecutionControllerConfig;
  store: ObjectStore;
  shutdown: AbortSignal;
  scope: ControllerScope;
  group: ControllerScope[] | undefined;
  members: Map<string, RuntimeMember>;
  first: RuntimeMember;
  unit: string;
  runtime: string;
  stdio: boolean;
  /** Set when this run's trials run on a Harbor provider instead of Kubernetes. */
  provider?: {
    name: string;
    labels: Record<string, string>;
    modelSecret?: ProviderModelSecret;
    /** The provider SDK's key variable and value, passed only to the local Harbor child. */
    keyEnv?: string | null;
    key?: string;
    /** The real model key a proxy-less sandbox holds, redacted from every output. */
    deliveredModelKey?: string;
  };
};

const runtimeKubernetes = ({ config, first, scope }: RuntimePlan) => {
  const { work, targets, model } = first;
  const unplanned = {
    kubeconfig: controllerChildKubeconfig(config),
    namespace: computeNamespace(config),
    image: work.candidate.runtime.image,
    disk_mib: work.resources.disk_mib,
    controller_managed: true,
    allow_fixture: rehearsalModelFixture(config),
    ...(work.config.settings.network ? { network: work.config.settings.network } : {}),
    apparmor: config.CONTROLLER_TRIAL_APPARMOR,
    ...model.network,
    ...(targets.candidate_env.length ? { candidate_env: targets.candidate_env } : {}),
    ...(targets.egress.length ? { egress: targets.egress } : {}),
  };
  const kubernetes =
    work.plan_auth === true
      ? { ...unplanned, plan_auth: { execution_id: scope.execution_id, org_id: scope.org_id } }
      : unplanned;
  // The plan Secret is mounted only on Claude Code pods; Harbor expects every other pod without it.
  const placedKubernetes = (agent: EvalAgent) => (agent.kind === 'claude' ? kubernetes : unplanned);
  return { kubernetes, placedKubernetes };
};

/**
 * A provider run has no Kubernetes environment. The provider block is written only for a
 * provider whose proxy holds the model key; local Docker keeps its own job environment.
 */
const runtimeProvider = ({ config, provider }: RuntimePlan) =>
  provider
    ? {
        provider: {
          provider: provider.name,
          sandbox_timeout_sec: config.CONTROLLER_SANDBOX_TIMEOUT_SEC,
          labels: provider.labels,
          ...(provider.modelSecret ? { model_secret: provider.modelSecret } : {}),
        },
      }
    : {};

/** The part of a runtime plan the trial's model credentials are built from. */
type EnvironmentPlan = {
  first: {
    targets: Pick<RuntimeMember['targets'], 'environment'>;
    work: { config: Pick<RuntimeMember['work']['config'], 'env'> };
  };
  members: Map<
    string,
    Pick<RuntimeMember, 'credential' | 'modelName'> & {
      model: Pick<RuntimeMember['model'], 'nonce'>;
    }
  >;
  group: RuntimePlan['group'];
  provider?: { deliveredModelKey?: string } | undefined;
};

const credentialValue = (provider: EnvironmentPlan['provider'], nonce: string) =>
  provider?.deliveredModelKey ?? nonce;

/**
 * The trial's model credential values. A proxied sandbox holds a placeholder that
 * its proxy swaps; a delivered one (Docker) holds the real key, because nothing
 * between the trial and the provider would add it.
 */
export const runtimeEnvironment = ({ first, members, group, provider }: EnvironmentPlan) => {
  const environment = { ...first.targets.environment };
  const reserved = new Set([...members.values()].map((member) => member.credential));
  for (const member of members.values()) {
    const configured = first.work.config.env?.[member.modelName];
    if (configured && 'from_env' in configured) {
      if (group && reserved.has(configured.from_env)) {
        throw new Error('Model reference collides with a reserved runtime credential.');
      }
      environment[configured.from_env] = member.model.nonce;
    }
    environment[member.modelName] = member.model.nonce;
  }
  for (const member of members.values()) {
    environment[member.credential] = credentialValue(provider, member.model.nonce);
  }
  return environment;
};

const runtimeInputs = ({
  config,
  store,
  shutdown,
  scope,
  first,
  runtime,
  provider,
}: RuntimePlan) => {
  const { work } = first;
  if (work.prepared_image) {
    return copyControllerInputs(
      store,
      config.S3_BUCKET,
      {
        org_id: scope.org_id,
        evaluation_id: work.evaluation_id,
        execution_id: scope.execution_id,
      },
      work.input_manifest,
      runtime,
      shutdown,
    );
  }
  if (provider) {
    // A local preparation already staged the frozen inputs beside its candidate;
    // the provider runtime reads them from there.
    return Promise.resolve(
      join(
        controllerExecutionRoot({
          org_id: scope.org_id,
          evaluation_id: work.evaluation_id,
          execution_id: scope.execution_id,
        }),
        'inputs',
      ),
    );
  }
  return config.CONTROLLER_REHEARSAL === '1' ? config.CONTROLLER_REHEARSAL_INPUTS : undefined;
};

const runtimeInvocation = (
  plan: RuntimePlan,
  assignment: ReturnType<typeof assignedExecutionSchema.parse>,
) => {
  const { config, unit, scope, group, provider } = plan;
  const socketPath = join(
    config.CONTROLLER_STATE_DIRECTORY,
    'sockets',
    unit.slice('malm-kube-'.length, 'malm-kube-'.length + 24) + '.sock',
  );
  const invocation = provider
    ? controllerProviderRuntimeInvocationSchema.parse({
        protocol: 'controller_provider_v1',
        assignment,
        scope,
      })
    : controllerRuntimeInvocationSchema.parse({
        protocol: 'controller_kubernetes_v1',
        assignment,
        scope,
        ...(group ? { runtime_group: group } : {}),
        ...(plan.stdio ? {} : { socket_path: socketPath }),
      });
  return { socketPath, invocation };
};

const journalRuntimeRequest = async (plan: RuntimePlan, computeRuntimeName: string | undefined) => {
  const { config, members, unit, runtime, group } = plan;
  for (const member of members.values()) {
    await saveControllerFact(join(member.root, 'runtime-requested.json'), {
      scope: member.scope,
      unit,
      artifact_sha256: config.CONTROLLER_RUNTIME_SHA256,
      runtime_directory: runtime,
      ...(group ? { runtime_group: group } : {}),
      placement_protocol: 'journal_before_create_v1',
      ...(computeRuntimeName ? { compute_name: computeRuntimeName } : {}),
    });
  }
};

/** The accepted profile applies to each agent pod separately in Kubernetes. */
const runtimeProfile = ({ first, members }: RuntimePlan) => ({
  ...createTaskEnforcement({ ...first.work.resources, concurrency: 1 }),
  effective_concurrency: members.size,
});

/** A provider's key is passed only to its local Harbor child, never stored in the assignment. */
const runtimeProviderEnvironment = (plan: RuntimePlan) => {
  const { provider } = plan;
  return {
    ...runtimeEnvironment(plan),
    ...(provider?.keyEnv && provider.key ? { [provider.keyEnv]: provider.key } : {}),
  };
};

const assignedExecution = (
  plan: RuntimePlan,
  shape: {
    profile: ReturnType<typeof runtimeProfile>;
    kubernetes: ReturnType<typeof runtimeKubernetes> | undefined;
    environment: Record<string, string>;
    inputs: string | undefined;
    computeImage: string | undefined;
  },
) => {
  const { scope, runtime, members, first } = plan;
  const { profile, kubernetes, environment, inputs, computeImage } = shape;
  return assignedExecutionSchema.parse({
    execution_id: scope.execution_id,
    directory: join(computeImage ? controllerComputeWorkspace : runtime, 'run'),
    input_directory: inputs && computeImage ? join(controllerComputeWorkspace, 'inputs') : inputs,
    config: first.work.config,
    candidate: first.work.candidate,
    attempts: [...members.values()].map((member) => member.work.attempt),
    task_enforcement: profile,
    ...(kubernetes ? { kubernetes: kubernetes.kubernetes } : {}),
    ...runtimeProvider(plan),
    environment,
    model_credentials: [...members.values()].map((member) => ({
      trial_id: member.scope.trial_id,
      attempt: member.scope.attempt,
      credential_env: member.credential,
      base_url: member.model.base_url,
    })),
  });
};

/** Stage the shared runtime directory, build its assignment and journal the request per member. */
export const prepareRuntimeAssignment = async (plan: RuntimePlan) => {
  const { config, scope, group, runtime, stdio, provider } = plan;
  await mkdir(runtime, { recursive: true, mode: 0o750 });
  // A crashed attempt may have handed the runtime root over already; the input
  // copy writes inside it, so take it back first.
  await reclaimDirectoryFromRuntime(runtime);
  const computeImage = provider ? undefined : config.CONTROLLER_COMPUTE_IMAGE;
  const profile = runtimeProfile(plan);
  const kubernetes = provider ? undefined : runtimeKubernetes(plan);
  const inputs = await runtimeInputs(plan);
  const assignment = assignedExecution(plan, {
    profile,
    kubernetes,
    environment: runtimeProviderEnvironment(plan),
    inputs,
    computeImage,
  });
  const computeRuntimeName = computeImage ? computeName(config, scope, group) : undefined;
  const framed = stdio || Boolean(computeImage) || Boolean(provider);
  const { socketPath, invocation } = runtimeInvocation(plan, assignment);
  await journalRuntimeRequest(plan, computeRuntimeName);
  return {
    profile,
    placedKubernetes: kubernetes?.placedKubernetes,
    computeImage,
    framed,
    inputs,
    assignment,
    socketPath,
    invocation,
  };
};

export type RuntimeAssignment = Awaited<ReturnType<typeof prepareRuntimeAssignment>>;
