import { codedFailure } from '../coded-failure.ts';

const failure = (
  code: string,
  message: string,
  hint = 'Correct the agent configuration in eval.json, then retry.',
) => codedFailure('execution', { code: `EVAL_${code}`, message, hint });

export const agentsErrors = {
  pluginFormatUnsupported: (agentKind: string, format: string) =>
    failure(
      'PLUGIN_FORMAT_UNSUPPORTED',
      `${agentKind} cannot natively load ${format} plugins in this evaluator. Select a compatible agent or its native package format; no components were converted or omitted.`,
    ),
  openCodeProviderUnsupported: (provider: string) =>
    failure(
      'OPEN_CODE_PROVIDER_UNSUPPORTED',
      `OpenCode provider “${provider}” is not supported. Use openai/model, anthropic/model or deepseek/model.`,
    ),
};
