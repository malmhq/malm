import {
  providerSandboxSettingsSchema,
  taskEnforcementSchema,
  type PlanAuth,
  type TrialRecord,
} from '@malm/eval-contracts';
import { chmod, cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { dockerSandboxProvider, isJsonObject } from '@malm/contracts';

import { writeComposeFiles } from './trial-compose.ts';
import { harborEvaluationJobSchema } from './schemas/harbor-evaluation-job.schema.ts';
import { configureEvaluationAgent } from '../../agents/configure-agent.ts';
import { httpMcpForwarderSchema } from '../proxies/http-mcp-forwarder-route.schema.ts';
import { setupEnvironmentNames } from '../../preparation/install/install-plan.ts';
import { requireCliRecorderRuntime } from '../../preparation/runtime/cli-recorder.ts';
import { sandboxEnvironmentDefinition } from '../../preparation/runtime/build-image.ts';
import { configureEvaluationPlugin } from '../../agents/configure-plugin.ts';
import {
  assertBoundedJob,
  assertLaunchable,
  jobSecurityProfile,
  planLoginForAgent,
  planMounts,
} from './job-config-validation.ts';
import type {
  MccpRoute,
  SecurityProfile,
  TaskEnforcement,
  WriteJobInput,
} from './job-config.types.ts';
/** Environment names that must never reach a Claude plan execution. */
const CLAUDE_PLAN_BLOCKED_ENV_NAMES = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_CUSTOM_HEADERS',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
]);

/** Environment names that must never reach a ChatGPT plan execution. */
const CHATGPT_PLAN_BLOCKED_ENV_NAMES = new Set([
  'OPENAI_API_KEY',
  'CODEX_API_KEY',
  'OPENAI_BASE_URL',
  'CODEX_HOME',
]);

const planBlockedEnvNames = (plan: PlanAuth | null) =>
  plan === 'claude-plan'
    ? CLAUDE_PLAN_BLOCKED_ENV_NAMES
    : plan === 'chatgpt-plan'
      ? CHATGPT_PLAN_BLOCKED_ENV_NAMES
      : new Set<string>();

/**
 * Malm runs no setup timeout. Harbor bounds agent setup (which carries the
 * candidate install) at 360s unless the job raises it; this value outlives any
 * real sandbox, so the sandbox lifetime stays the only backstop.
 */
const NO_SETUP_TIMEOUT_SEC = 7 * 24 * 3600;

/** The trial's own secret names: never an agent, model or plan-blocked variable. */
const trialSecretNames = (input: WriteJobInput, plan: PlanAuth | null) =>
  setupEnvironmentNames(input.config, [
    ...(input.modelCredentials?.map((binding) => binding.credential_env) ?? []),
    ...planBlockedEnvNames(plan),
  ]);

/** The candidate install every configured agent carries, when the candidate has one. */
const installKwarg = (input: WriteJobInput, plan: PlanAuth | null, installScriptPath: string) =>
  input.candidate.install
    ? {
        script: installScriptPath,
        uploads: input.candidate.install.uploads.map((upload) => ({
          source: upload.source,
          target: upload.target,
        })),
        // The trial's own secrets reach setup; model and sandbox secrets never do.
        env_names: trialSecretNames(input, plan),
        records_cli: input.candidate.install.commands.length > 0,
      }
    : undefined;

/** The plugin wiring and candidate install every configured agent receives. */
const configuredAgents = (input: WriteJobInput, plan: PlanAuth | null, installScriptPath: string) =>
  input.config.agents.map((agent, index) => {
    const configured = configureEvaluationAgent(agent, index, planMounts(input, plan));
    const loginFile = planLoginForAgent(input, plan, agent);
    if (loginFile !== undefined) {
      // The agent uploads this host file into the sandbox before it starts.
      configured.agent.kwargs['plan_login_file'] = loginFile;
    }
    // Malm runs no setup timeout: a source install may compile for a long time,
    // and the sandbox lifetime is the only backstop. Harbor otherwise caps agent
    // setup at 360s, and the candidate install runs inside setup.
    configured.agent.override_setup_timeout_sec = NO_SETUP_TIMEOUT_SEC;
    const install = installKwarg(input, plan, installScriptPath);
    if (install !== undefined) {
      configured.agent.kwargs['malm_install'] = install;
    }
    if (input.candidate.kind === 'plugin') {
      configured.agent.kwargs['plugin'] = configureEvaluationPlugin(agent, input.candidate);
      if (agent.kind === 'opencode') {
        const existing = configured.agent.kwargs['opencode_config'];
        configured.agent.kwargs['opencode_config'] = {
          ...(isJsonObject(existing) ? existing : {}),
          plugin: [
            `file://${input.candidate.root}${input.candidate.entry ? `/${input.candidate.entry.replace(/^\.\//u, '')}` : ''}`,
          ],
        };
      }
    }
    return configured;
  });

/** The MCP route a forwarded trial reads, from its own assigned URL and header. */
const forwarderRoute = (input: WriteJobInput): MccpRoute | undefined => {
  if (input.candidate.kind !== 'mcp-http' || !input.candidate.auth) {
    return undefined;
  }
  return httpMcpForwarderSchema.parse(
    input.mcpForwardingUrl
      ? {
          url: input.mcpForwardingUrl,
          header: 'authorization',
          prefix: 'Bearer ',
          key_env: input.candidate.auth.key_env,
        }
      : { url: input.candidate.url, ...input.candidate.auth },
  );
};

/** Names only: each value reaches the trial through its selected credentials. */
const candidateEnvironment = (input: WriteJobInput, plan: PlanAuth | null) =>
  Object.fromEntries(trialSecretNames(input, plan).map((name) => [name, `\${${name}:?}`]));

const annotateAgents = (
  agents: ReturnType<typeof configuredAgents>,
  {
    input,
    mcpRoute,
    environment,
  }: { input: WriteJobInput; mcpRoute: MccpRoute | undefined; environment: Record<string, string> },
) => {
  for (const { agent } of agents) {
    if (!input.mcpForwardingUrl && mcpRoute) {
      // Names only: the value reaches the agent through candidate_env.
      agent.kwargs['mcp_http_auth'] = {
        header: mcpRoute.header,
        key_env: mcpRoute.key_env,
        prefix: mcpRoute.prefix ?? '',
      };
    }
    if (agent.import_path === 'malm_agents:PreparedCodex') {
      agent.kwargs['mcp_env_vars'] = Object.keys(environment);
    }
  }
};

const providerJobEnvironment = (input: WriteJobInput) => {
  if (!input.provider) {
    throw new Error('A provider job environment requires its provider settings.');
  }
  // The environment type names the provider; its settings carry only what the class reads.
  return {
    type: input.provider.provider,
    delete: true,
    kwargs: {
      malm_provider: providerSandboxSettingsSchema
        .omit({ provider: true })
        .strip()
        .parse(input.provider),
    },
  };
};

const dockerJobEnvironment = (
  input: WriteJobInput,
  shape: {
    profile: TaskEnforcement | undefined;
    securityProfile: SecurityProfile;
    mcpRoute: MccpRoute | undefined;
  },
) => {
  return {
    type: 'docker',
    delete: true,
    kwargs: {
      // A local Docker run carries the same bounded profile as a direct run; its
      // provider settings only add Malm's labels for the controller's identity.
      ...(input.provider ? { malm_provider: { labels: input.provider.labels } } : {}),
      ...(shape.profile
        ? { malm_task_enforcement: shape.profile, malm_security_profile: shape.securityProfile }
        : {}),
      ...(input.candidate.kind === 'mcp-http'
        ? {
            malm_http_probe: shape.mcpRoute ? 'http://127.0.0.1:8788/mcp' : input.candidate.url,
          }
        : {}),
      ...(shape.mcpRoute ? { malm_mcp_route: shape.mcpRoute } : {}),
      ...(input.candidate.kind === 'mcp-stdio'
        ? {
            malm_stdio_probe: {
              command: input.candidate.command,
              args: input.candidate.args,
            },
          }
        : {}),
      ...(input.config.connection_check
        ? { malm_connection_check: input.config.connection_check }
        : {}),
    },
  };
};

/** A hosted provider builds its own image; local Docker runs Harbor's Docker environment. */
const providerJob = (input: WriteJobInput): boolean =>
  input.provider !== undefined && input.provider.provider !== dockerSandboxProvider;

/** The job environment: a Harbor provider or a direct docker trial. */
const jobEnvironment = (
  input: WriteJobInput,
  shape: {
    profile: TaskEnforcement | undefined;
    securityProfile: SecurityProfile;
    mcpRoute: MccpRoute | undefined;
    environment: Record<string, string>;
  },
) => {
  if (providerJob(input)) {
    return providerJobEnvironment(input);
  }
  return dockerJobEnvironment(input, shape);
};

/**
 * A provider builds one image from this definition: no compose file and no
 * per-evaluation bytes, so every evaluation reuses the same template. Local
 * Docker writes its bounded compose file beside each task instead.
 */
const writeTaskEnvironment = async (
  input: WriteJobInput,
  shape: {
    profile: TaskEnforcement | undefined;
    securityProfile: SecurityProfile;
    environment: Record<string, string>;
  },
) => {
  if (!providerJob(input)) {
    await writeComposeFiles(input, shape);
    return;
  }
  await writeProviderTaskEnvironment(input);
};

const writeProviderTaskEnvironment = async (input: WriteJobInput) => {
  const definition = await sandboxEnvironmentDefinition();
  for (const task of input.taskDirectories) {
    const environment = join(task, 'environment');
    await mkdir(environment, { recursive: true, mode: 0o700 });
    await writeFile(join(environment, 'Dockerfile'), definition.dockerfile, { mode: 0o600 });
    const readiness = join(environment, 'mcp-readiness-check');
    await cp(definition.readiness, readiness, { recursive: true });
    // The sealed runtime ships this directory read-only; the controller must be
    // able to remove the task copy on retry, and a read-only directory denies it.
    await chmod(readiness, 0o700);
    await writeFile(join(environment, 'cli-recorder.mjs'), definition.recorder, { mode: 0o600 });
  }
};

/** The per-trial model credential binding the Python launcher reads. */
const modelCredentialFor = (input: WriteJobInput, trial: TrialRecord) => {
  const binding = input.modelCredentials?.find(
    (candidate) => candidate.trial_id === trial.trial_id && candidate.attempt === trial.attempt,
  );
  if (input.modelCredentials && !binding) {
    throw new Error('Selected trial has no per-trial model credential binding.');
  }
  if (!binding) {
    return {};
  }
  return {
    // The Python launcher reads this binding as `credential_env`;
    // eval.json's interface key (`key_env`) is a different field.
    model_credential: {
      credential_env: binding.credential_env,
      base_url: binding.base_url,
    },
  };
};

const assignmentDocument = (input: WriteJobInput) => ({
  workspace_directory: input.workspaceDirectory,
  trials: input.attempts.map((trial) => ({
    trial_id: trial.trial_id,
    attempt: trial.attempt,
    scenario_id: trial.scenario_id,
    coding_agent_index: input.agentIndexes
      ? input.agentIndexes.indexOf(trial.coding_agent_index)
      : trial.coding_agent_index,
    repetition: trial.repetition,
    ...modelCredentialFor(input, trial),
  })),
});

/** The plan this job delivers, from the CLI's local login file. */
const jobPlan = (input: WriteJobInput): PlanAuth | null => input.planLogin?.plan ?? null;

/** The attempts one job runs: one per selected trial on a sandbox, else repetitions. */
const jobAttempts = (input: WriteJobInput) =>
  input.provider ? input.attempts.length : (input.repetitions ?? input.config.settings.repetitions);

export const writeJobConfig = async (input: WriteJobInput): Promise<void> => {
  const plan = jobPlan(input);
  const profile = input.taskEnforcement
    ? taskEnforcementSchema.parse(input.taskEnforcement)
    : undefined;
  assertLaunchable(input, plan);
  const securityProfile = await jobSecurityProfile(input, profile);
  assertBoundedJob(input, profile);
  await requireCliRecorderRuntime(input.config, input.candidate);
  const installScriptPath = join(input.directory, 'install.sh');
  if (input.candidate.install) {
    // Every trial uploads this exact script; its hash is recorded with the candidate.
    await writeFile(installScriptPath, input.candidate.install.script, { mode: 0o600 });
  }
  const agents = configuredAgents(input, plan, installScriptPath);
  const mcpRoute = forwarderRoute(input);
  await mkdir(join(input.directory, 'tasks'), { recursive: true, mode: 0o700 });
  // Compose saves references only; the trial receives its selected credentials at startup.
  const environment = candidateEnvironment(input, plan);
  annotateAgents(agents, { input, mcpRoute, environment });
  await writeTaskEnvironment(input, { profile, securityProfile, environment });
  const job = harborEvaluationJobSchema.parse({
    job_name: 'malm-evaluation',
    jobs_dir: input.evidenceDirectory,
    n_attempts: jobAttempts(input),
    n_concurrent_trials: input.concurrency ?? input.config.settings.concurrency,
    quiet: true,
    retry: { max_retries: 0 },
    environment: jobEnvironment(input, { profile, securityProfile, mcpRoute, environment }),
    verifier: { disable: true },
    agents: agents.map(({ agent }) => agent),
    tasks: input.taskDirectories.map((path) => ({ path })),
  });
  await writeFile(join(input.directory, 'harbor-job.json'), `${JSON.stringify(job, null, 2)}\n`, {
    mode: 0o600,
  });
  await writeFile(
    join(input.directory, 'malm-assignment.json'),
    `${JSON.stringify(assignmentDocument(input), null, 2)}\n`,
    { mode: 0o600 },
  );
};
