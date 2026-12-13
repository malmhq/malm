import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ObjectStore } from '@malm/object-storage';
import {
  assignedExecutionSchema,
  controllerProviderRuntimeInvocationSchema,
  createTaskEnforcement,
} from '@malm/eval-contracts';
import type { ControllerScope, ProviderModelSecret } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { copyControllerInputs } from '../preparation/inputs.ts';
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
  /** The Harbor provider that runs this attempt's sandbox. */
  provider: {
    name: string;
    labels: Record<string, string>;
    modelSecret?: ProviderModelSecret;
    /** The provider SDK's key variable and value, passed only to the local Harbor child. */
    keyEnv?: string | null;
    key?: string;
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

const runtimeEnvironment = ({ first, members }: RuntimePlan) => {
  const environment = { ...first.targets.environment };
  for (const member of members.values()) {
    const configured = first.work.config.env?.[member.modelName];
    if (configured && 'from_env' in configured) {
      environment[configured.from_env] = member.model.nonce;
    }
    environment[member.modelName] = member.model.nonce;
  }
  for (const member of members.values()) {
    environment[member.credential] = member.model.nonce;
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
  return config.CONTROLLER_REHEARSAL === '1' ? config.CONTROLLER_REHEARSAL_INPUTS : undefined;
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
