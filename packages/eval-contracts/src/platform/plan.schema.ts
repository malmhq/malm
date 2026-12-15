import { z } from 'zod';
/**
 * A plan login Malm delivers into the sandbox instead of a provider API key.
 * `claude-plan` is a Claude Code subscription login; `chatgpt-plan` is a Codex
 * ChatGPT login.
 */
export const planAuthSchema = z.enum(['claude-plan', 'chatgpt-plan']);
export type PlanAuth = z.infer<typeof planAuthSchema>;

/** The agent kind a plan login authenticates. */
export const planAuthKind = (plan: PlanAuth): 'claude' | 'codex' =>
  plan === 'claude-plan' ? 'claude' : 'codex';

/** How a message names the plan. */
export const planDisplayName = (plan: PlanAuth): string =>
  plan === 'claude-plan' ? 'Claude' : 'ChatGPT';

/** How a message names the coding agent a plan runs. */
export const planAgentName = (plan: PlanAuth): string =>
  plan === 'claude-plan' ? 'Claude Code' : 'Codex';

/** The plan login an agent names in eval.json, or null when it pays with an API key. */
export const evalAgentPlan = (agent: { auth: { kind: string } }): PlanAuth | null =>
  planAuthSchema.safeParse(agent.auth.kind).data ?? null;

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
