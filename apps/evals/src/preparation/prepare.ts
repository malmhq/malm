import { canonicalJson, toJsonValue } from '@malm/contracts';
import type { EvalConfig, PreparedEvalCandidate } from '@malm/eval-contracts';

import { loadEvaluationEnvironment, resolveEvaluationEnvironment } from '../credentials.ts';
import { createPreparationDirectory, savePreparedEvalCandidate } from '../storage/preparations.ts';
import { withPreparationDocker } from './docker/context.ts';
import {
  deferInstallMcpDiscovery,
  deferPodMcpDiscovery,
  inspectHttpMcp,
} from './interfaces/mcp.ts';
import { ensureRuntimeImage } from './runtime/build-image.ts';
import { preparationOptionsSchema } from './prepare.schema.ts';
import type { PreparationProgress, PreparationOptions } from './prepare.schema.ts';
import { buildInstallPlan } from './install/install-plan.ts';
import { checkInstallPlan } from './install/install-check.ts';
import { stageSource } from './install/stage.ts';
import { retainPreparedImage } from './docker/build/export.ts';

/** How one preparation runs; every field is optional. */
type PreparationSettings = {
  onProgress?: PreparationProgress | undefined;
  environment?: NodeJS.ProcessEnv | undefined;
  options?: PreparationOptions | undefined;
  protectedAddresses?: readonly string[] | undefined;
  imageExport?: 'oci_v1' | undefined;
};

type Scoped = ReturnType<typeof preparationOptionsSchema.parse> | undefined;

const saveCandidate = async (
  config: EvalConfig,
  candidate: PreparedEvalCandidate,
  run: { scoped: Scoped; imageExport: 'oci_v1' | undefined },
) => {
  if (run.imageExport) {
    if (!run.scoped) {
      throw new Error('Portable image export requires bounded preparation ownership.');
    }
    await retainPreparedImage(run.scoped, candidate);
  }
  await savePreparedEvalCandidate(config.evaluation_id, candidate, run.scoped);
};

type HttpMcpInterface = Extract<EvalConfig['interface'], { kind: 'mcp-http' }>;

const httpMcpAuth = (
  config: EvalConfig,
  mcp: HttpMcpInterface,
  run: { deferred: boolean; environment: NodeJS.ProcessEnv },
) => {
  const { auth } = mcp;
  const credentialName = auth?.key_env;
  const credentialValue =
    credentialName && !run.deferred
      ? resolveEvaluationEnvironment(config, [credentialName], run.environment)[credentialName]
      : undefined;
  return auth && credentialValue
    ? { auth: { header: auth.header, value: `${auth.prefix ?? ''}${credentialValue}` } }
    : {};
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
  const { onProgress, options, protectedAddresses = [], imageExport } = settings;
  const scoped = options ? preparationOptionsSchema.parse(options) : undefined;
  if (scoped && scoped.owner.config_sha256 !== canonicalJson(toJsonValue(config)).hash) {
    throw new Error('Scoped preparation configuration changed.');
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
    const runtime = await ensureRuntimeImage(preparationDirectory);
    const staged = await stageSource({
      evaluationDirectory,
      config,
      preparationDirectory,
      environment,
      protectedAddresses,
    });
    const plan = buildInstallPlan({
      config,
      ...(staged.executable ? { executable: staged.executable } : {}),
      ...(staged.project ? { project: staged.project } : {}),
    });
    const check = await checkInstallPlan({
      config,
      runtime,
      plan,
      directory: preparationDirectory,
      environment,
    });
    const install = plan.script.trim() ? { ...plan, checked: check.checked } : undefined;
    const candidate = await candidateFor(
      { config, runtime, install, staged, environment },
      config.interface,
    );
    await saveCandidate(config, candidate, { scoped, imageExport });
    onProgress?.('completed');
    return candidate;
  });
};

type CandidateInput = {
  config: EvalConfig;
  runtime: PreparedEvalCandidate['runtime'];
  install: PreparedEvalCandidate['install'];
  staged: Awaited<ReturnType<typeof stageSource>>;
  environment: NodeJS.ProcessEnv;
};

type Interface = EvalConfig['interface'];

const httpCandidate = async (
  input: CandidateInput,
  target: Extract<Interface, { kind: 'mcp-http' }>,
): Promise<PreparedEvalCandidate> => {
  const { config, install, runtime, staged } = input;
  const deferred = target.auth !== undefined;
  const inspected = deferred
    ? deferPodMcpDiscovery()
    : await inspectHttpMcp({
        runtime,
        url: target.url,
        ...httpMcpAuth(config, target, { deferred: true, environment: input.environment }),
      });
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
    throw new Error('A stdio MCP server requires a source or setup commands to install it.');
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
    throw new Error('A plugin candidate requires its staged project, source and install plan.');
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
    throw new Error('A CLI evaluation requires a source or setup commands to install it.');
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
