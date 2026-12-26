import { EvaluationError } from '../execution/errors.ts';
import { preparationErrors } from './errors.ts';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import type {
  EvalConfig,
  PreparedEvalCandidate,
  ProviderPreparationSandbox,
} from '@malm/eval-contracts';

import { cp } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { loadEvaluationEnvironment } from '../credentials.ts';
import { createPreparationDirectory, savePreparedEvalCandidate } from '../storage/preparations.ts';
import { withPreparationDocker } from './docker/context.ts';
import {
  deferInstallMcpDiscovery,
  deferPodMcpDiscovery,
  inspectHttpMcp,
} from './interfaces/mcp.ts';
import { ensureRuntimeImage, providerRuntime } from './runtime/build-image.ts';
import { preparationOptionsSchema } from './prepare.schema.ts';
import type { PreparationProgress, PreparationOptions } from './prepare.schema.ts';
import { buildInstallPlan } from './install/install-plan.ts';
import { checkInstallPlan } from './install/install-check.ts';
import { stageSource } from './install/stage.ts';

/** How one preparation runs; every field is optional. */
type PreparationSettings = {
  onProgress?: PreparationProgress | undefined;
  environment?: NodeJS.ProcessEnv | undefined;
  options?: PreparationOptions | undefined;
  protectedAddresses?: readonly string[] | undefined;
  /** A provider organization: install and check in its sandbox, never on local Docker. */
  provider?: ProviderPreparationSandbox | undefined;
  signal?: AbortSignal | undefined;
};

type Scoped = ReturnType<typeof preparationOptionsSchema.parse> | undefined;

/** Setup script files may read any uploaded input, so the sandbox gets them all. */
const stageSetupInputs = async (
  evaluationDirectory: string,
  config: EvalConfig,
  preparationDirectory: string,
) => {
  if (!config.setup?.some((step) => typeof step !== 'string')) {
    return undefined;
  }
  const inputs = join(preparationDirectory, 'inputs');
  await cp(evaluationDirectory, inputs, {
    recursive: true,
    // The controller's own records sit at the root of the inputs.
    filter: (source) => !relative(evaluationDirectory, source).startsWith('.manifest'),
  });
  return inputs;
};

const saveCandidate = async (
  config: EvalConfig,
  candidate: PreparedEvalCandidate,
  run: { scoped: Scoped },
) => {
  await savePreparedEvalCandidate(config.evaluation_id, candidate, run.scoped);
};

/**
 * Prepare one evaluation: the shared runtime image every sandbox starts from, the
 * install script every trial runs, and the declared identity of the interface.
 * Nothing is built or started here; the install check runs the exact script once.
 */
export const prepareEvaluation = async (
  evaluationDirectory: string,
  config: EvalConfig,
  settings: PreparationSettings = {},
): Promise<PreparedEvalCandidate> => {
  const { onProgress, options, protectedAddresses = [], provider, signal } = settings;
  const scoped = options ? preparationOptionsSchema.parse(options) : undefined;
  if (scoped && scoped.owner.config_sha256 !== canonicalJson(toJsonValue(config)).hash) {
    throw new InvariantError('Scoped preparation configuration changed.');
  }
  const loaded = await loadEvaluationEnvironment(
    evaluationDirectory,
    settings.environment ?? process.env,
  );
  const environment = loaded.values;
  onProgress?.('starting');
  const preparationDirectory = await createPreparationDirectory(config.evaluation_id, scoped);
  return withPreparationDocker(scoped, async () => {
    onProgress?.('building-image');
    const runtime = provider
      ? await providerRuntime(config.environment)
      : await ensureRuntimeImage(preparationDirectory);
    const staged = await stageSource({
      evaluationDirectory,
      config,
      preparationDirectory,
      environment,
      protectedAddresses,
      provider,
      signal,
    });
    const inputs = await stageSetupInputs(evaluationDirectory, config, preparationDirectory);
    const plan = buildInstallPlan({
      config,
      inputs,
      ...(staged.executable ? { executable: staged.executable } : {}),
      ...(staged.project ? { project: staged.project } : {}),
    });
    const check = await checkInstallPlan({
      config,
      runtime,
      plan,
      directory: preparationDirectory,
      environment,
      provider,
      signal,
    });
    const install = plan.script.trim() ? { ...plan, checked: check.checked } : undefined;
    const candidate = await candidateFor(
      { config, runtime, install, staged, local: provider === undefined },
      config.interface,
    );
    await saveCandidate(config, candidate, { scoped });
    onProgress?.('completed');
    return candidate;
  });
};

type CandidateInput = {
  config: EvalConfig;
  runtime: PreparedEvalCandidate['runtime'];
  install: PreparedEvalCandidate['install'];
  staged: Awaited<ReturnType<typeof stageSource>>;
  /** False when a provider sandbox is the only place anything runs. */
  local: boolean;
};

type Interface = EvalConfig['interface'];

const httpCandidate = async (
  input: CandidateInput,
  target: Extract<Interface, { kind: 'mcp-http' }>,
): Promise<PreparedEvalCandidate> => {
  const { install, runtime, staged } = input;
  // A credential never enters preparation: discovery waits for the trial.
  const inspected =
    target.auth || !input.local
      ? deferPodMcpDiscovery()
      : await inspectHttpMcp({ runtime, url: target.url });
  return {
    kind: 'mcp-http',
    runtime,
    identity: staged.identity,
    inspection: Array.isArray(inspected) ? { kind: 'mcp', tools: inspected } : inspected,
    name: target.server_name,
    url: target.url,
    ...(target.auth ? { auth: target.auth } : {}),
    ...(install ? { install } : {}),
  };
};

const stdioCandidate = (
  input: CandidateInput,
  target: Extract<Interface, { kind: 'mcp-stdio' }>,
): PreparedEvalCandidate => {
  const { install, runtime, staged } = input;
  if (!install) {
    throw new EvaluationError(preparationErrors.stdioNeedsSource());
  }
  return {
    kind: 'mcp-stdio',
    identity: staged.identity,
    runtime,
    install,
    command: target.command,
    args: target.args ?? [],
    name: target.server_name,
    // The server is installed inside the sandbox, so discovery waits for the trial.
    inspection: deferInstallMcpDiscovery(),
  };
};

const pluginCandidate = (input: CandidateInput): PreparedEvalCandidate => {
  const { config, install, runtime, staged } = input;
  const source = config.source;
  if (!source || !staged.plugin || !staged.project || !install) {
    throw new InvariantError(
      'A plugin candidate requires its staged project, source and install plan.',
    );
  }
  return {
    kind: 'plugin',
    source,
    ...staged.plugin,
    identity: staged.identity,
    runtime,
    install,
    root: '/opt/malm/plugin',
  };
};

const cliCandidate = (input: CandidateInput, target: Extract<Interface, { kind: 'cli' }>) => {
  const { install, runtime, staged } = input;
  if (!install) {
    throw new EvaluationError(preparationErrors.cliNeedsSource());
  }
  return {
    kind: 'cli' as const,
    identity: staged.identity,
    runtime,
    install,
    command: target.command,
    args: [],
    inspection: { kind: 'cli' as const, command: target.command },
  };
};

/** The candidate record each interface kind saves; nothing here builds or starts anything. */
const candidateFor = (
  input: CandidateInput,
  target: Interface,
): PreparedEvalCandidate | Promise<PreparedEvalCandidate> => {
  switch (target.kind) {
    case 'mcp-http':
      return httpCandidate(input, target);
    case 'mcp-stdio':
      return stdioCandidate(input, target);
    case 'plugin':
      return pluginCandidate(input);
    case 'cli':
      return cliCandidate(input, target);
  }
};
