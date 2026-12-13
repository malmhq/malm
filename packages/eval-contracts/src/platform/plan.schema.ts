import { z } from 'zod';
/**
 * A plan login Malm delivers into the sandbox instead of a provider API key.
 * `claude-plan` is a Claude Code subscription login; `chatgpt-plan` is a Codex
 * ChatGPT login.
 */
export const planAuthSchema = z.enum(['claude-plan', 'chatgpt-plan']);
export type PlanAuth = z.infer<typeof planAuthSchema>;

/** The coding-agent kind a plan login authenticates. */
export const planAuthKind = (plan: PlanAuth): 'claude' | 'codex' =>
  plan === 'claude-plan' ? 'claude' : 'codex';

/** How a message names the plan. */
export const planDisplayName = (plan: PlanAuth): string =>
  plan === 'claude-plan' ? 'Claude' : 'ChatGPT';

/** How a message names the coding agent a plan runs. */
export const planAgentName = (plan: PlanAuth): string =>
  plan === 'claude-plan' ? 'Claude Code' : 'Codex';

/** Whether this agent runs on the plan login rather than an API key. */
export const agentRunsOnPlan = (
  plan: PlanAuth | null | undefined,
  agent: { kind: string },
): boolean => plan !== null && plan !== undefined && planAuthKind(plan) === agent.kind;

/** The private login file the controller stages for a sandbox or reviewer. */
export const planLoginFileSchema = z.string().startsWith('/').max(4096);
