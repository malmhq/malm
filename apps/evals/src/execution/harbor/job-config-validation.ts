import {
  evalAgentPlan,
  planAgentName,
  planDisplayName,
  type EvalAgent,
  type PlanAuth,
} from '@malm/eval-contracts';
import { nativeSecurityProfileSchema } from './schemas/harbor-evaluation-job.schema.ts';
import { readTrialSecurityProfile } from '../../runtime/container-security.ts';
import type { SecurityProfile, TaskEnforcement, WriteJobInput } from './job-config.types.ts';

/** The in-sandbox file a local Docker trial uploads each plan kind's login to. */
const CLAUDE_PLAN_LOGIN_PATH = '/run/malm-plan/claude/oauth-token';
const CHATGPT_PLAN_LOGIN_PATH = '/run/malm-plan/chatgpt/auth.json';

const planLoginPath = (plan: PlanAuth) =>
  plan === 'claude-plan' ? CLAUDE_PLAN_LOGIN_PATH : CHATGPT_PLAN_LOGIN_PATH;

/** The mount path a plan agent reads, for a local upload file. */
export const planMounts = (input: WriteJobInput, agent: EvalAgent) => {
  const plan = evalAgentPlan(agent);
  return plan === null || !planLoginForAgent(input, agent)
    ? {}
    : plan === 'claude-plan'
      ? { claude: planLoginPath(plan) }
      : { codex: planLoginPath(plan) };
};

/** The delivered login file for the plan this agent names, if the run delivers one. */
export const planLoginForAgent = (input: WriteJobInput, agent: EvalAgent) => {
  const plan = evalAgentPlan(agent);
  return plan === null ? undefined : input.planLogins?.find((login) => login.plan === plan)?.file;
};

/** An agent that names a plan needs that plan's login delivered. */
export const assertPlanAgents = (input: WriteJobInput) => {
  for (const agent of input.config.agents.trials) {
    const plan = evalAgentPlan(agent);
    if (plan && !planLoginForAgent(input, agent)) {
      throw new Error(
        `A ${planAgentName(plan)} agent on the ${planDisplayName(plan)} plan needs its plan login delivered to the sandbox.`,
      );
    }
  }
};

/** A plan trial has the dependencies the job cannot infer from its configuration. */
export const assertLaunchable = (input: WriteJobInput) => {
  assertPlanAgents(input);
};

/** The security profile the trial receives, derived only when the caller left it open. */
export const jobSecurityProfile = async (
  input: WriteJobInput,
  profile: TaskEnforcement | undefined,
): Promise<SecurityProfile> => {
  const securityProfile = nativeSecurityProfileSchema.parse(
    input.securityProfile ?? (profile ? await readTrialSecurityProfile() : 'internal-local-v1'),
  );
  if (input.securityProfile && !profile) {
    throw new Error('Explicit trial security requires the bounded resource profile.');
  }
  if (input.modelCredentials && !profile) {
    throw new Error('Hosted model forwarding requires a bounded task enforcement profile.');
  }
  return securityProfile;
};

/** The bounded profile and forwarding options must agree with the job's trials. */
export const assertBoundedJob = (input: WriteJobInput, profile: TaskEnforcement | undefined) => {
  if (
    profile &&
    (input.concurrency ?? input.config.settings.concurrency) !== profile.effective_concurrency
  ) {
    throw new Error('Runtime concurrency differs from its task enforcement profile.');
  }
  if (
    input.mcpForwardingUrl &&
    (!profile || input.candidate.kind !== 'mcp-http' || !input.candidate.auth)
  ) {
    throw new Error('OAuth forwarding requires an assigned bounded MCP trial.');
  }
};
