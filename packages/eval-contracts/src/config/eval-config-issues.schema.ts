import { z } from 'zod';
import { pluginSourceKinds } from './eval-source.schema.ts';

const evalConfigRefineInputSchema = z.object({
  agents: z.object({
    trials: z.array(
      z.object({ auth: z.object({ kind: z.string(), key_env: z.string().optional() }) }),
    ),
    reviewer: z
      .object({ auth: z.object({ kind: z.string(), key_env: z.string().optional() }) })
      .optional(),
    analyst: z
      .object({ auth: z.object({ kind: z.string(), key_env: z.string().optional() }) })
      .optional(),
  }),
  env: z
    .record(z.string(), z.union([z.object({ kind: z.string() }), z.object({ secret: z.string() })]))
    .optional(),
  settings: z.object({ repetitions: z.number() }),
  interface: z.object({ kind: z.string(), commands: z.array(z.string()).optional() }),
  setup: z.array(z.unknown()).optional(),
  source: z
    .object({ kind: z.string(), build: z.unknown().optional(), include: z.unknown().optional() })
    .optional(),
  scenarios: z.array(
    z.object({
      id: z.string(),
      requirements: z.array(z.unknown()).optional(),
      expectations: z.array(z.unknown()).optional(),
    }),
  ),
});

const cliRequirementMatchSchema = z.object({
  kind: z.literal('cli'),
  match: z.object({ any_of: z.array(z.object({ prefix: z.array(z.string()) })) }),
});

type RefineInput = z.infer<typeof evalConfigRefineInputSchema>;

const trialCountIssues = (config: RefineInput, context: z.RefinementCtx) => {
  const trials =
    config.scenarios.length * config.agents.trials.length * config.settings.repetitions;
  if (!Number.isSafeInteger(trials)) {
    context.addIssue({
      code: 'custom',
      path: ['settings', 'repetitions'],
      message:
        'Reduce scenarios × agents.trials × settings.repetitions so the trial count fits a safe integer.',
    });
  }
};

const missingSourceMessage = (kind: RefineInput['interface']['kind']) => {
  if (kind === 'cli') {
    return 'CLI evaluations require source or setup: declare the CLI package or executable, or the shell commands that install it.';
  }
  if (kind === 'plugin') {
    return 'Plugin evaluations require source: declare a pinned npm package, Git commit, marketplace plugin or local folder.';
  }
  return 'Stdio MCP requires a source or setup so Malm can install its server in the evaluation sandbox.';
};

/** Setup commands install a CLI or stdio MCP server; a plugin loads a staged folder. */
const installsInterface = ({ interface: target, source, setup }: RefineInput) =>
  source !== undefined || (target.kind !== 'plugin' && (setup?.length ?? 0) > 0);

const sourceIssues = (config: RefineInput, context: z.RefinementCtx) => {
  const { interface: target, source } = config;
  if (target.kind !== 'mcp-http' && !installsInterface(config)) {
    context.addIssue({
      code: 'custom',
      path: ['source'],
      message: missingSourceMessage(target.kind),
    });
  }
  if (source?.kind === 'git-repository' && !source.build && target.kind !== 'plugin') {
    context.addIssue({
      code: 'custom',
      path: ['source', 'build'],
      message:
        'Add source.build for this executable Git source, or declare interface.kind plugin to load packaged files.',
    });
  }
};

const gitBuildIssues = ({ source }: RefineInput, context: z.RefinementCtx) => {
  if (source?.kind === 'git-repository' && source.build && !source.include) {
    context.addIssue({
      code: 'custom',
      path: ['source', 'include'],
      message: 'Add source.include to list the project files the build uses.',
    });
  }
};

const marketplaceIssues = (
  { interface: target, source }: RefineInput,
  context: z.RefinementCtx,
) => {
  if (target.kind !== 'plugin' && source?.kind === 'marketplace') {
    context.addIssue({
      code: 'custom',
      path: ['source', 'kind'],
      message: 'Marketplace sources load plugins: set interface.kind to plugin.',
    });
  }
};

const pluginSourceIssues = (config: RefineInput, context: z.RefinementCtx) => {
  const { interface: target, source } = config;
  if (target.kind !== 'plugin' || !source) {
    return;
  }
  if (!pluginSourceKinds.has(source.kind)) {
    context.addIssue({
      code: 'custom',
      path: ['source'],
      message:
        'Change source.kind to npm, git-repository, marketplace or local for a plugin interface.',
    });
  }
  if (source.kind === 'git-repository' && source.build) {
    context.addIssue({
      code: 'custom',
      path: ['source', 'build'],
      message: 'Remove source.build: plugin Git sources load packaged files without building.',
    });
  }
};

/** Every agent eval.json names, with the path of its auth for an issue. */
const namedAgents = (config: RefineInput) => [
  ...config.agents.trials.map((agent, index) => ({
    ...agent,
    path: ['agents', 'trials', index, 'auth'],
  })),
  ...(config.agents.reviewer
    ? [{ ...config.agents.reviewer, path: ['agents', 'reviewer', 'auth'] }]
    : []),
  ...(config.agents.analyst
    ? [{ ...config.agents.analyst, path: ['agents', 'analyst', 'auth'] }]
    : []),
];

const agentEnvIssues = (config: RefineInput, context: z.RefinementCtx) => {
  for (const { auth, path } of namedAgents(config)) {
    const declared = auth.key_env === undefined ? undefined : config.env?.[auth.key_env];
    if (
      auth.key_env !== undefined &&
      (!declared || !('kind' in declared) || declared.kind !== 'env')
    ) {
      context.addIssue({
        code: 'custom',
        path,
        message: 'Declare this variable under env as an environment reference.',
      });
    }
  }
};

const pluginRequirementIssues = (
  config: RefineInput,
  scenarioIndex: number,
  context: z.RefinementCtx,
) => {
  if (config.interface.kind !== 'plugin') {
    return;
  }
  const commands = config.interface.commands ?? [];
  config.scenarios[scenarioIndex]?.requirements?.forEach((requirement, requirementIndex) => {
    const match = cliRequirementMatchSchema.safeParse(requirement);
    const recorded = match.data?.match.any_of.some((alternative) =>
      commands.includes(alternative.prefix[0] ?? ''),
    );
    if (match.success && !recorded) {
      context.addIssue({
        code: 'custom',
        path: ['scenarios', scenarioIndex, 'requirements', requirementIndex],
        message:
          'Declare plugin CLI requirement executables under interface.commands so their invocations can be recorded.',
      });
    }
  });
};

const scenarioIssues = (config: RefineInput, context: z.RefinementCtx) => {
  const ids = new Set<string>();
  config.scenarios.forEach((scenario, index) => {
    pluginRequirementIssues(config, index, context);
    if (ids.has(scenario.id)) {
      context.addIssue({
        code: 'custom',
        path: ['scenarios', index, 'id'],
        message: 'Duplicate scenario id. Give each scenario a unique id.',
      });
    }
    ids.add(scenario.id);
  });
};

const idHolderSchema = z.object({ id: z.string() });

/** Every requirement and expectation id, with its path. */
const checkIds = (config: RefineInput) =>
  config.scenarios.flatMap(({ requirements = [], expectations = [] }, index) =>
    Object.entries({ requirements, expectations }).flatMap(([kind, list]) =>
      list.flatMap((item, itemIndex) => {
        const holder = idHolderSchema.safeParse(item);
        return holder.success
          ? [{ id: holder.data.id, path: ['scenarios', index, kind, itemIndex, 'id'] }]
          : [];
      }),
    ),
  );

/** Results name a check by its id, so one id means one check in the whole evaluation. */
const duplicateCheckIds = (config: RefineInput, context: z.RefinementCtx) => {
  const firstUses = new Map<string, string>();
  for (const { id, path } of checkIds(config)) {
    const first = firstUses.get(id);
    if (first === undefined) {
      firstUses.set(id, path.join('.'));
    } else {
      context.addIssue({
        code: 'custom',
        path,
        message: `Duplicate id "${id}", already used at ${first}. Give every requirement and expectation its own id.`,
      });
    }
  }
};

/** For newly written definitions only, so saved records that repeat an id stay readable. */
export const checkIdIssues = (rawConfig: unknown, context: z.RefinementCtx) => {
  const parsed = evalConfigRefineInputSchema.safeParse(rawConfig);
  if (parsed.success) {
    duplicateCheckIds(parsed.data, context);
  }
};

/** Object-level rules shared by the authored, request and stored configuration. */
export const evalConfigIssues = (rawConfig: unknown, context: z.RefinementCtx) => {
  const parsedConfig = evalConfigRefineInputSchema.safeParse(rawConfig);
  if (!parsedConfig.success) {
    return;
  }
  for (const issues of [
    trialCountIssues,
    sourceIssues,
    gitBuildIssues,
    marketplaceIssues,
    pluginSourceIssues,
    agentEnvIssues,
    scenarioIssues,
  ]) {
    issues(parsedConfig.data, context);
  }
};
