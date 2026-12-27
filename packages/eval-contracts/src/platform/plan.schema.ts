import { z } from 'zod';
/**
 * A plan login Malm delivers into the sandbox instead of a provider API key.
 * `claude-plan` is a Claude Code subscription login; `chatgpt-plan` is a Codex
 * ChatGPT login; `opencode-go-plan` is an OpenCode Go login Malm saved itself.
 */
export const planAuthSchema = z.enum(['claude-plan', 'chatgpt-plan', 'opencode-go-plan']);
export type PlanAuth = z.infer<typeof planAuthSchema>;

const planNames: Record<
  PlanAuth,
  { kind: 'claude' | 'codex' | 'opencode'; display: string; agent: string }
> = {
  'claude-plan': { kind: 'claude', display: 'Claude', agent: 'Claude Code' },
  'chatgpt-plan': { kind: 'codex', display: 'ChatGPT', agent: 'Codex' },
  'opencode-go-plan': { kind: 'opencode', display: 'OpenCode Go', agent: 'OpenCode' },
};

/** The agent kind a plan login authenticates. */
export const planAuthKind = (plan: PlanAuth) => planNames[plan].kind;

/** How a message names the plan. */
export const planDisplayName = (plan: PlanAuth): string => planNames[plan].display;

/** How a message names the coding agent a plan runs. */
export const planAgentName = (plan: PlanAuth): string => planNames[plan].agent;

/** The plan login an agent names in eval.json, or null when it pays with an API key. */
export const evalAgentPlan = (agent: { auth: { kind: string } }): PlanAuth | null =>
  planAuthSchema.safeParse(agent.auth.kind).data ?? null;

/**
 * How each agent says its provider refused the plan login, or that the login could not renew.
 * Test only the agent's own error text, never a whole output: a product can print these.
 */
const planRefusals: Record<PlanAuth, RegExp> = {
  'claude-plan': /(?:api_error_status"?\s*[:=]\s*|Failed to authenticate\. API Error: )401\b/u,
  'chatgpt-plan':
    /Failed to refresh token status=40[01]\b|access token could not be refreshed|log out and sign in again/iu,
  // The error event of `opencode run --format json`.
  'opencode-go-plan': /"type":"error"[^\n]*"statusCode":401\b/u,
};

export const planLoginRefused = (plan: PlanAuth, output: string): boolean =>
  planRefusals[plan].test(output);

/**
 * The same for the error a review or analysis ended with. It holds no tool output, so a bare
 * Codex 401 counts too; a trial reads that one from Codex's final event instead.
 */
export const planErrorRefused = (plan: PlanAuth, error: string): boolean =>
  planLoginRefused(plan, error) ||
  (plan === 'chatgpt-plan' && /unexpected status 401\b/iu.test(error));

/** The failure code of a trial that stopped because its plan login no longer works. */
export const planSignInRequiredCode = 'PLAN_SIGN_IN_REQUIRED';

/** Every plan login the agents name, once each. */
export const evalAgentPlans = (agents: readonly { auth: { kind: string } }[]): PlanAuth[] => [
  ...new Set(agents.flatMap((agent) => evalAgentPlan(agent) ?? [])),
];

/** The private login file the controller stages for a sandbox or reviewer. */
export const planLoginFileSchema = z.string().startsWith('/').max(4096);

/**
 * What each plan login is, as data: the file the controller stages for a run and the
 * file the agent reads inside the sandbox. A new login type is a new entry here.
 */
export const planCredentials: Record<PlanAuth, { stagedFile: string; sandboxPath: string }> = {
  'claude-plan': { stagedFile: 'claude-token', sandboxPath: '/run/malm-plan/claude/oauth-token' },
  'chatgpt-plan': {
    stagedFile: 'chatgpt-auth.json',
    sandboxPath: '/run/malm-plan/chatgpt/auth.json',
  },
  'opencode-go-plan': {
    stagedFile: 'opencode-go-key',
    sandboxPath: '/run/malm-plan/opencode-go/key',
  },
};

/**
 * The one delivery rule. A plan login is always delivered into the sandbox, where the
 * agent can read it. An API key goes through the sandbox's header proxy when it has one,
 * and is delivered otherwise.
 */
export const credentialDelivery = (
  credential: PlanAuth | 'api-key',
  sandbox: { headerProxy: boolean },
): 'proxy' | 'delivered' =>
  credential === 'api-key' && sandbox.headerProxy ? 'proxy' : 'delivered';

/** The delivery of the credential one agent names in eval.json. */
export const evalAgentDelivery = (
  agent: { auth: { kind: string } },
  sandbox: { headerProxy: boolean },
) => credentialDelivery(evalAgentPlan(agent) ?? 'api-key', sandbox);

/**
 * The `opencode-go-plan` value, one field per line and never a refresh token: the Go API key or
 * access token, then the workspace id (absent when none). The controller stages it as is; the
 * agent reads both lines.
 */
export const opencodeGoPlanValueSchema = z.string().regex(/^[^\s\p{Cc}]+(\n[^\s\p{Cc}]*)?$/u);

export const opencodeGoPlanValue = (login: { token: string; workspace: string | null }): string =>
  [login.token, login.workspace].filter((line) => line !== null).join('\n');

/**
 * The `sk-ant-oat` prefix matches the setup tokens `claude setup-token` prints
 * today; it is not a documented Claude Code rule.
 */
export const claudeOauthTokenPattern = /^sk-ant-oat[\x21-\x7e]{70,4086}$/u;
