import {
  secretReferences,
  observationSecretMatches,
  observationSecretReference,
} from '../secrets.ts';
import type { Transaction } from '../../database/connection.ts';
import { and, eq } from 'drizzle-orm';
import { secrets } from '../database/tables/secrets.ts';
import {
  type inputManifestSchema,
  modelKeyVariable,
  modelProviderSchema,
  modelRouteForAgent,
  evalAgentCredentialEnv,
  evalModelAgents,
  taskPidLimit,
  type EvalConfig,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { ApiError, type SandboxProvider } from '@malm/contracts';
import { readSavedSandbox, refusedSandboxBlocker } from '../../sandboxes/service.ts';
import { planBlockers } from './plan-admission.ts';
import {
  secretCredentials,
  environmentCredentials,
  type CredentialBlocker,
} from './credentials.ts';
import { modelSecretProvider } from './controller/model-secret.ts';
import { BUILDER_INTERFACE_KINDS } from './controller/preparation/interface-kinds.ts';

const requireSupportedInterface = (config: EvalConfig) => {
  if (!BUILDER_INTERFACE_KINDS.includes(config.interface.kind)) {
    throw new ApiError({
      status: 400,
      code: 'EXECUTION_PROFILE_UNAVAILABLE',
      message: `This server cannot run ${config.interface.kind} evals yet. Set interface.kind to "cli" with a published package or an uploaded Linux executable, "mcp-stdio" with a published package, "mcp-http" for a remote server, or "plugin" with an npm package, Git commit, marketplace plugin or uploaded folder.`,
    });
  }
};

const anAgentUsesSecret = (config: EvalConfig) =>
  config.agents.trials.some((agent) => {
    const key = evalAgentCredentialEnv(agent);
    const binding = key === undefined ? undefined : config.env?.[key];
    return binding !== undefined && 'secret' in binding;
  });

const requireSupportedSecrets = (config: EvalConfig) => {
  const references = secretReferences(config);
  if (
    config.connection_check ||
    (references.length > 0 &&
      ((config.interface.kind !== 'mcp-stdio' &&
        config.interface.kind !== 'mcp-http' &&
        config.interface.kind !== 'cli') ||
        anAgentUsesSecret(config)))
  ) {
    throw new ApiError({
      status: 400,
      code: 'EXECUTION_PROFILE_UNAVAILABLE',
      message:
        'Trial secrets support static environment values for CLI, stdio MCP and HTTP MCP only.',
    });
  }
};

const requireMcpHttpAuth = (config: EvalConfig) => {
  if (config.interface.kind !== 'mcp-http' || !config.interface.auth) {
    return;
  }
  const binding = config.env?.[config.interface.auth.key_env];
  if (!binding || !('secret' in binding)) {
    throw new ApiError({
      status: 400,
      code: 'EXECUTION_PROFILE_UNAVAILABLE',
      message: `MCP header authentication needs ${config.interface.auth.key_env} to reference a Secret for the MCP server's origin. Run malm eval setup to select one.`,
    });
  }
};

const requireCodexMcpAuth = (config: EvalConfig) => {
  if (config.interface.kind === 'mcp-http' && config.interface.auth) {
    const { header, prefix = '' } = config.interface.auth;
    // Codex sends an environment variable only as a Bearer token or a whole header value.
    const bearer = header.toLowerCase() === 'authorization' && prefix === 'Bearer ';
    if (
      !bearer &&
      prefix !== '' &&
      config.agents.trials.some((agent) => agent.harness === 'codex')
    ) {
      throw new ApiError({
        status: 400,
        code: 'EXECUTION_PROFILE_UNAVAILABLE',
        message:
          'Codex can send the MCP credential only as an Authorization header with the "Bearer " prefix, or as a header value with no prefix. Change auth.prefix or remove the Codex agent.',
      });
    }
  }
};

const requireSupportedSource = (config: EvalConfig) => {
  // A plugin Git source is fetched and snapshotted inside the disk-limited builder; it never builds.
  if (config.source?.kind === 'git-repository' && config.interface.kind !== 'plugin') {
    throw new ApiError({
      status: 400,
      code: 'EXECUTION_PROFILE_UNAVAILABLE',
      message:
        'Git checkout preparation is unavailable until its writable storage has an enforced disk limit. Submit a published package or native executable instead.',
    });
  }
  if (config.source?.kind === 'go' || config.source?.kind === 'cargo') {
    throw new ApiError({
      status: 400,
      code: 'EXECUTION_PROFILE_UNAVAILABLE',
      message:
        "Go and Cargo sources aren't supported on the local server yet; use npm, PyPI or an uploaded local executable.",
    });
  }
};

const requireStdioPackageSource = (config: EvalConfig) => {
  const kind = config.source?.kind;
  if (config.interface.kind === 'mcp-stdio' && !['npm', 'pypi', 'package'].includes(kind ?? '')) {
    throw new ApiError({
      status: 400,
      code: 'EXECUTION_PROFILE_UNAVAILABLE',
      message:
        'A stdio MCP server needs an npm or PyPI package, published or uploaded, as its source on this server.',
    });
  }
};

const requireSupportedAgents = (config: EvalConfig) => {
  for (const agent of evalModelAgents(config)) {
    try {
      modelRouteForAgent(agent);
    } catch {
      throw new ApiError({
        status: 400,
        code: 'EXECUTION_PROFILE_UNAVAILABLE',
        message: `The ${agent.harness} agent on ${agent.model} has a model Malm cannot run. Use a model name of 1 to 120 characters from a supported provider: ${modelProviderSchema.options.join(', ')}.`,
        hint: 'Change the agent model in eval.json, then save the evaluation again.',
      });
    }
  }
};

export const requireSupportedProfile = (config: EvalConfig) => {
  requireSupportedInterface(config);
  requireSupportedSecrets(config);
  requireMcpHttpAuth(config);
  requireCodexMcpAuth(config);
  requireSupportedSource(config);
  requireStdioPackageSource(config);
  requireSupportedAgents(config);
};
export const requireDeclaredSource = (
  config: EvalConfig,
  manifest: z.infer<typeof inputManifestSchema>,
) => {
  const source = config.source;
  if (source?.kind !== 'local' && source?.kind !== 'package') {
    return;
  }
  if (config.interface.kind === 'plugin') {
    if (!manifest.files.some((file) => file.path.startsWith(`${source.path}/`))) {
      throw new ApiError({
        status: 409,
        code: 'EVALUATION_SOURCE_INPUT_MISSING',
        message: 'Upload and seal the declared plugin folder before submitting.',
      });
    }
    return;
  }
  if (!manifest.files.some((file) => file.path === source.path && file.bytes > 0)) {
    throw new ApiError({
      status: 409,
      code: 'EVALUATION_SOURCE_INPUT_MISSING',
      message: 'Upload and seal the declared source file before submitting.',
    });
  }
};

export const executionResourcesFor = (config: EvalConfig, trialCount: number) => {
  const concurrency = Math.min(config.settings.concurrency, trialCount);
  return {
    concurrency,
    cpu_millis: 1000,
    memory_mib: 1792,
    disk_mib: 1024,
    pids: taskPidLimit(1),
    timeout_seconds: 0,
  };
};

/** The controller reads its own pinned observer row; refuse an unusable one at submit. */
const observationSecretBlockers = async (client: Transaction, config: EvalConfig) => {
  const blockers: CredentialBlocker[] = [];
  for (const reference of observationSecretReference(config)) {
    if (!reference.id || !reference.revision) {
      blockers.push({
        code: 'SECRET_REQUIRED',
        message: `Observer secret ${reference.secret} is not synchronized. Select it with malm eval setup before execution.`,
        hint: 'Run malm eval setup to select the observer secret, then run the evaluation again.',
      });
      continue;
    }
    const [row] = await client
      .select({
        name: secrets.name,
        use: secrets.use,
        status: secrets.status,
        auth: secrets.auth,
        destinations: secrets.destinations,
      })
      .from(secrets)
      .where(and(eq(secrets.id, reference.id), eq(secrets.revision, reference.revision)))
      .for('share');
    if (!row || !observationSecretMatches(row, reference, config)) {
      blockers.push({
        code: 'SECRET_CHANGED',
        message: `Observer secret ${reference.secret} is missing, changed or inactive, or shares the agent credential. Select a separate active static Secret for https://api.linear.app with malm eval setup.`,
        hint: 'Run malm eval setup to select a separate active static Secret for https://api.linear.app.',
      });
    }
  }
  return blockers;
};

/** Every API-key agent needs its provider's active `model` secret; a plan agent needs none. */
const modelSecretBlockers = async (client: Transaction, config: EvalConfig) => {
  const blockers: CredentialBlocker[] = [];
  const checked = new Set<string>();
  for (const agent of evalModelAgents(config)) {
    if (evalAgentCredentialEnv(agent) === undefined) {
      continue;
    }
    let provider: ReturnType<typeof modelSecretProvider>;
    try {
      provider = modelSecretProvider(agent);
    } catch {
      continue; // requireSupportedAgents already reports an unsupported provider
    }
    if (checked.has(provider)) {
      continue;
    }
    checked.add(provider);
    const [row] = await client
      .select({ id: secrets.id })
      .from(secrets)
      .where(
        and(eq(secrets.name, provider), eq(secrets.use, 'model'), eq(secrets.status, 'active')),
      );
    if (!row) {
      blockers.push({
        code: 'SANDBOX_MODEL_SECRET_MISSING',
        message: `The ${agent.harness} agent on ${agent.model} pays with an API key, but no active model secret named "${provider}" is saved.`,
        hint: `Run malm secrets add ${provider} --use model --from-env ${modelKeyVariable[provider]}, then run the evaluation again.`,
      });
    }
  }
  return blockers;
};

/** The organization whose sandbox choice is checked, and the providers this server refuses. */
type SandboxRefusal = { orgId: string; refused: readonly SandboxProvider[] };

export const executionCredentialReadiness = async (
  client: Transaction,
  config: EvalConfig,
  { sandbox }: { sandbox?: SandboxRefusal } = {},
) => {
  const { connected, unsupported, refusedAddress } = await secretCredentials(client, config);
  const refusedSandbox = sandbox
    ? refusedSandboxBlocker(
        (await readSavedSandbox(client, sandbox.orgId)).provider,
        sandbox.refused,
      )
    : undefined;
  const credentials = [...connected, ...environmentCredentials(config)];
  return {
    credentials,
    blockers: [
      ...(refusedSandbox ? [refusedSandbox] : []),
      ...unsupported,
      ...(await planBlockers(client, evalModelAgents(config))),
      ...(await modelSecretBlockers(client, config)),
      ...(await observationSecretBlockers(client, config)),
      // A refused address is already explained, so it gets no second, generic blocker.
      ...credentialBlockers(credentials.filter((item) => !refusedAddress.has(item.reference))),
    ],
  };
};

const credentialBlockers = (
  credentials: {
    source: string;
    configured: boolean | null;
    enabled: boolean | null;
    reference: string;
  }[],
) =>
  credentials
    .filter((item) => !item.configured || !item.enabled)
    .map((item): CredentialBlocker => ({
      code: item.source === 'customer_secret' ? 'SECRET_NOT_READY' : 'SECRET_REFERENCE_UNAVAILABLE',
      message:
        item.source === 'customer_secret'
          ? `Secret ${item.reference} is missing, changed, disabled or unauthorized. Select and authorize the intended secret with malm eval setup; no execution was submitted.`
          : `Required reference ${item.reference} is not a Secret. Add it as a Secret with malm secrets add --use trial, or use a Secret reference.`,
      hint:
        item.source === 'customer_secret'
          ? 'Run malm eval setup to select and authorize the intended secret.'
          : `Run malm secrets add ${item.reference} --use trial, or use a Secret reference in eval.json.`,
    }));
