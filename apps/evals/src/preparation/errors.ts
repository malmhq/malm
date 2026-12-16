import { failure } from './failure.ts';

export const preparationErrors = {
  hostedWritableCheckout: () =>
    failure(
      'PREPARE_HOSTED_CHECKOUT_UNSUPPORTED',
      'Hosted preparation cannot use a writable host checkout until its bounded disk lifecycle is available. Submit a published package or native executable instead.',
      'Submit a published package or native executable.',
    ),
  buildExecutableMismatch: () =>
    failure(
      'PREPARE_BUILD_EXECUTABLE_MISMATCH',
      'source.build.executable must match the configured CLI or stdio MCP command.',
      'Set source.build.executable to the interface command, then retry setup.',
    ),
  recorderCommandsNotUnique: () =>
    failure(
      'PREPARE_RECORDER_COMMANDS_DUPLICATE',
      'CLI recorder commands must be unique.',
      'Remove duplicate recorder commands, then retry setup.',
    ),
  pythonCommandRequired: () =>
    failure(
      'PREPARE_PYTHON_COMMAND_REQUIRED',
      'Python package installation requires a CLI or stdio MCP command.',
      'Set the interface command, then retry setup.',
    ),
  goCommandRequired: () =>
    failure(
      'PREPARE_GO_COMMAND_REQUIRED',
      'Go package installation requires a CLI or stdio MCP command.',
      'Set the interface command, then retry setup.',
    ),
  rustCommandRequired: () =>
    failure(
      'PREPARE_RUST_COMMAND_REQUIRED',
      'Rust crate installation requires a CLI or stdio MCP command.',
      'Set the interface command, then retry setup.',
    ),
  gitBuildCommandRequired: () =>
    failure(
      'PREPARE_GIT_BUILD_COMMAND_REQUIRED',
      'A Git build requires a CLI or stdio MCP command.',
      'Set the interface command, then retry setup.',
    ),
  sourceCommandRequired: () =>
    failure(
      'PREPARE_INTERFACE_COMMAND_REQUIRED',
      'This source needs a CLI or stdio MCP command.',
      'Set the interface command, then retry setup.',
    ),
  gitCommandSourceNeedsBuild: () =>
    failure(
      'PREPARE_GIT_BUILD_REQUIRED',
      'A Git command source requires source.build; a plugin loads packaged files.',
      'Add source.build to the Git command source, then retry setup.',
    ),
  gitCommandSourceNeedsBuildShort: () =>
    failure(
      'PREPARE_GIT_COMMAND_BUILD_REQUIRED',
      'A Git command source requires source.build.',
      'Add source.build to the Git command source, then retry setup.',
    ),
  marketplaceOnlyPlugins: () =>
    failure(
      'PREPARE_MARKETPLACE_PLUGIN_ONLY',
      'A marketplace source only loads plugins.',
      'Use a plugin interface with a marketplace source, or choose another source kind.',
    ),
  commandNameInvalid: () =>
    failure(
      'PREPARE_COMMAND_NAME_INVALID',
      'Set the interface command to a single executable name, such as my-cli. Malm installs the interface under that name; do not use an absolute path or a shell command.',
      'Set the interface command to a single executable name.',
    ),
  pluginArchiveLink: () =>
    failure(
      'PREPARE_PLUGIN_ARCHIVE_LINK',
      'Plugin archives must contain regular files and directories; links are not supported.',
      'Repackage the plugin without links, then retry setup.',
    ),
  pluginArchivePathEscape: () =>
    failure(
      'PREPARE_PLUGIN_ARCHIVE_PATH',
      'Plugin archive paths must remain inside package/.',
      'Repackage the plugin so every path is inside package/, then retry setup.',
    ),
  pluginInterfaceRequired: () =>
    failure(
      'PREPARE_PLUGIN_INTERFACE_REQUIRED',
      'A plugin project requires a plugin interface.',
      'Set a plugin interface in eval.json, then retry setup.',
    ),
  pluginSourceRequired: () =>
    failure(
      'PREPARE_PLUGIN_SOURCE_REQUIRED',
      'A plugin evaluation requires a source: a pinned npm package, Git commit, marketplace plugin or local folder.',
      'Add a plugin source to eval.json, then retry setup.',
    ),
  mcpToolListInvalid: () =>
    failure(
      'PREPARE_MCP_TOOL_LIST_INVALID',
      'MCP readiness check returned an invalid tool list.',
      'Check that the MCP server lists its tools correctly, then retry setup.',
    ),
  pluginPathEscape: (path: string) =>
    failure(
      'PREPARE_PLUGIN_PATH_ESCAPE',
      `Plugin path ${path} escapes its package root.`,
      'Keep plugin paths inside the package, then retry setup.',
    ),
  pluginFormatUnknown: () =>
    failure(
      'PREPARE_PLUGIN_FORMAT_UNKNOWN',
      'Plugin format is ambiguous or unknown. Set interface.format to claude, codex, opencode or agent-plugins.',
      'Set interface.format, then retry setup.',
    ),
  pluginEntryNotOpenCode: () =>
    failure(
      'PREPARE_PLUGIN_ENTRY_UNSUPPORTED',
      'interface.entry applies only to OpenCode JavaScript or TypeScript plugins.',
      'Remove interface.entry, then retry setup.',
    ),
  pluginSchemaMissing: () =>
    failure(
      'PREPARE_PLUGIN_SCHEMA_MISSING',
      'Portable plugins require the Agent Plugins 1.0.0 schema in root plugin.json.',
      'Declare the Agent Plugins 1.0.0 schema in plugin.json, then retry setup.',
    ),
  pluginSkillPathEscape: () =>
    failure(
      'PREPARE_PLUGIN_SKILL_PATH',
      'Plugin skill paths must remain inside the package.',
      'Keep skill paths inside the package, then retry setup.',
    ),
  openCodeEntryEscape: () =>
    failure(
      'PREPARE_PLUGIN_ENTRY_PATH',
      'OpenCode entry must remain inside the package.',
      'Keep interface.entry inside the package, then retry setup.',
    ),
  stdioNeedsSource: () =>
    failure(
      'PREPARE_STDIO_SOURCE_REQUIRED',
      'A stdio MCP server requires a source or setup commands to install it.',
      'Add a source or setup commands to eval.json, then retry setup.',
    ),
  cliNeedsSource: () =>
    failure(
      'PREPARE_CLI_SOURCE_REQUIRED',
      'A CLI evaluation requires a source or setup commands to install it.',
      'Add a source or setup commands to eval.json, then retry setup.',
    ),
  recorderChangedAfterPreparation: () =>
    failure(
      'PREPARE_RECORDER_CHANGED',
      'The recorded commands or install script changed after preparation. Run malm eval setup again before starting a new execution.',
      'Run malm eval setup again.',
    ),
  recorderMissing: () =>
    failure(
      'PREPARE_RECORDER_MISSING',
      'Prepared CLI recorder is missing or differs from the current runtime. Run malm eval setup again before starting a new execution.',
      'Run malm eval setup again.',
    ),
  runtimeCatalogTooLarge: () =>
    failure(
      'PREPARE_RUNTIME_CATALOG_TOO_LARGE',
      'The release runtime catalog exceeds its metadata allowance.',
      'Deploy a valid runtime catalog before accepting evaluations.',
    ),
  runtimeCatalogArchitecture: () =>
    failure(
      'PREPARE_RUNTIME_CATALOG_ARCHITECTURE',
      'The release runtime catalog does not support this worker architecture.',
      'Deploy a runtime catalog for this worker architecture before accepting evaluations.',
    ),
  runtimeMissing: (kind: string, installations: readonly string[]) =>
    failure(
      'PREPARE_RUNTIME_MISSING',
      `The release has no ${kind} runtime for ${installations.join(', ')}. Deploy a matching runtime catalog before accepting evaluations.`,
      'Deploy a matching runtime catalog before accepting evaluations.',
    ),
  runtimeImageChanged: (reference: string) =>
    failure(
      'PREPARE_RUNTIME_IMAGE_CHANGED',
      `Runtime ${reference} is missing or changed. Restore the exact release image before accepting evaluations.`,
      'Restore the exact release image before accepting evaluations.',
    ),
};
