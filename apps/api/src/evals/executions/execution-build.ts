import { ApiError } from '@malm/contracts';
import { hostedEvalConfigSchema, type EvalConfig, type ExecutionBuild } from '@malm/eval-contracts';

const refused = (message: string, hint: string) =>
  new ApiError({ status: 400, code: 'EXECUTION_BUILD_INVALID', message, hint });

const withAddress = (config: EvalConfig, url: string) => {
  if (config.interface.kind !== 'mcp-http') {
    throw refused(
      `An MCP address fits only a remote MCP server; this evaluation tests a ${config.interface.kind} interface.`,
      'Give a package version instead, or run an evaluation whose interface.kind is mcp-http.',
    );
  }
  return { ...config, interface: { ...config.interface, url } };
};

const withPackage = (config: EvalConfig, source: Exclude<ExecutionBuild, { kind: 'mcp-url' }>) => {
  const { kind } = config.interface;
  const fits =
    kind === 'cli' ||
    kind === 'mcp-stdio' ||
    (kind === 'plugin' && source.kind === 'npm' && config.source?.kind === 'npm');
  if (!config.source || !fits) {
    throw refused(
      `This evaluation cannot take a ${source.kind} package: it must test a CLI, a stdio MCP server or an npm plugin that has a source.`,
      'Change the saved evaluation with malm eval setup, or give an MCP address for a remote server.',
    );
  }
  return { ...config, source };
};

/** The configuration a run freezes: the saved one with only the tested build replaced. */
export const applyExecutionBuild = (
  config: EvalConfig,
  build: ExecutionBuild | undefined,
): EvalConfig => {
  if (!build) {
    return config;
  }
  return hostedEvalConfigSchema.parse(
    build.kind === 'mcp-url' ? withAddress(config, build.url) : withPackage(config, build),
  );
};
