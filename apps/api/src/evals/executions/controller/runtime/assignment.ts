import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ObjectStore } from '@malm/object-storage';
import {
  assignedExecutionSchema,
  controllerProviderRuntimeInvocationSchema,
  createTaskEnforcement,
} from '@malm/eval-contracts';
import type { ControllerScope, PlanAuth, ProviderModelSecret } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { copyControllerInputs, controllerExecutionRoot } from '../preparation/inputs.ts';
import { reclaimDirectoryFromRuntime } from '../runtime-directory.ts';
import { saveControllerFact } from '../state.ts';
import type { RuntimeMember } from './members.ts';

/** One runtime's shared inputs: its members, the primary attempt and where the runtime lives. */
export type RuntimePlan = {
  config: ExecutionControllerConfig;
  store: ObjectStore;
  shutdown: AbortSignal;
  scope: ControllerScope;
  members: Map<string, RuntimeMember>;
  first: RuntimeMember;
  unit: string;
  runtime: string;
  stdio: boolean;
  /** The plan login a local Docker trial uploads into its sandbox, from the CLI's own file. */
  planLogin?: { plan: PlanAuth; file: string };
  /** The Harbor provider that runs this attempt's sandbox. */
  provider: {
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

const runtimeProvider = ({ config, provider }: RuntimePlan) => ({
  provider: {
    provider: provider.name,
    sandbox_timeout_sec: config.CONTROLLER_SANDBOX_TIMEOUT_SEC,
    labels: provider.labels,
    ...(provider.modelSecret ? { model_secret: provider.modelSecret } : {}),
  },
});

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
  provider?: { deliveredModelKey?: string } | undefined;
};

const credentialValue = (provider: EnvironmentPlan['provider'], nonce: string) =>
  provider?.deliveredModelKey ?? nonce;

/**
 * The trial's model credential values. A proxied sandbox holds a placeholder that
 * its proxy swaps; a delivered one (Docker) holds the real key, because nothing
 * between the trial and the provider would add it.
 */
export const runtimeEnvironment = ({ first, members, provider }: EnvironmentPlan) => {
  const environment = { ...first.targets.environment };
  for (const member of members.values()) {
    const configured = first.work.config.env?.[member.modelName];
    if (configured && 'from_env' in configured) {
      environment[configured.from_env] = member.model.nonce;
    }
    environment[member.modelName] = member.model.nonce;
  }
  for (const member of members.values()) {
    environment[member.credential] = credentialValue(provider, member.model.nonce);
  }
  return environment;
};

const runtimeInputs = ({ config, store, shutdown, scope, first, runtime }: RuntimePlan) => {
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
};

const runtimeInvocation = (
  plan: RuntimePlan,
  assignment: ReturnType<typeof assignedExecutionSchema.parse>,
) =>
  controllerProviderRuntimeInvocationSchema.parse({
    protocol: 'controller_provider_v1',
    assignment,
    scope: plan.scope,
  });

const journalRuntimeRequest = async (plan: RuntimePlan) => {
  const { config, members, unit, runtime } = plan;
  for (const member of members.values()) {
    await saveControllerFact(join(member.root, 'runtime-requested.json'), {
      scope: member.scope,
      unit,
      artifact_sha256: config.CONTROLLER_RUNTIME_SHA256,
      runtime_directory: runtime,
      placement_protocol: 'journal_before_create_v1',
    });
  }
};

const runtimeProfile = ({ first, members }: RuntimePlan) => ({
  ...createTaskEnforcement({ ...first.work.resources, concurrency: 1 }),
  effective_concurrency: members.size,
});

/** A provider's key is passed only to its local Harbor child, never stored in the assignment. */
const runtimeProviderEnvironment = (plan: RuntimePlan) => {
  const { provider } = plan;
  return {
    ...runtimeEnvironment(plan),
    ...(provider.keyEnv && provider.key ? { [provider.keyEnv]: provider.key } : {}),
  };
};

const runtimePlanLogin = ({ planLogin }: RuntimePlan) =>
  planLogin ? { plan_login: planLogin } : {};

const assignedExecution = (
  plan: RuntimePlan,
  shape: {
    profile: ReturnType<typeof runtimeProfile>;
    environment: Record<string, string>;
    inputs: string | undefined;
  },
) => {
  const { scope, runtime, members, first } = plan;
  const { profile, environment, inputs } = shape;
  return assignedExecutionSchema.parse({
    execution_id: scope.execution_id,
    directory: join(runtime, 'run'),
    input_directory: inputs,
    config: first.work.config,
    candidate: first.work.candidate,
    attempts: [...members.values()].map((member) => member.work.attempt),
    task_enforcement: profile,
    ...runtimeProvider(plan),
    ...runtimePlanLogin(plan),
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
  const { runtime } = plan;
  await mkdir(runtime, { recursive: true, mode: 0o750 });
  // A crashed attempt may have handed the runtime root over already; the input
  // copy writes inside it, so take it back first.
  await reclaimDirectoryFromRuntime(runtime);
  const profile = runtimeProfile(plan);
  const inputs = await runtimeInputs(plan);
  const assignment = assignedExecution(plan, {
    profile,
    environment: runtimeProviderEnvironment(plan),
    inputs,
  });
  const invocation = runtimeInvocation(plan, assignment);
  await journalRuntimeRequest(plan);
  return {
    profile,
    framed: true,
    inputs,
    assignment,
    invocation,
  };
};

export type RuntimeAssignment = Awaited<ReturnType<typeof prepareRuntimeAssignment>>;
