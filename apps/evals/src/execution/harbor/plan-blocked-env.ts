import type { PlanAuth } from '@malm/eval-contracts';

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

/** Environment names that must never reach an OpenCode Go plan execution. */
const OPENCODE_GO_PLAN_BLOCKED_ENV_NAMES = new Set([
  'OPENCODE_API_KEY',
  'OPENCODE_AUTH_CONTENT',
  'OPENCODE_CONSOLE_TOKEN',
  'OPENCODE_CONFIG_CONTENT',
  'OPENCODE_GO_WORKSPACE',
]);

export const planBlockedEnvNames = (plans: PlanAuth[]) =>
  plans.flatMap((plan) => [
    ...{
      'claude-plan': CLAUDE_PLAN_BLOCKED_ENV_NAMES,
      'chatgpt-plan': CHATGPT_PLAN_BLOCKED_ENV_NAMES,
      'opencode-go-plan': OPENCODE_GO_PLAN_BLOCKED_ENV_NAMES,
    }[plan],
  ]);
