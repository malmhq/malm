import {
  planAgentName,
  planAuthKind,
  planDisplayName,
  type EvalAgent,
  type PlanAuth,
} from '@malm/eval-contracts';
import { nativeSecurityProfileSchema } from './schemas/harbor-evaluation-job.schema.ts';
import { readTrialSecurityProfile } from '../../runtime/container-security.ts';
import type { SecurityProfile, TaskEnforcement, WriteJobInput } from './job-config.types.ts';

/** The in-container token path a plan trial pod reads; the controller adds the mount. */
const CLAUDE_PLAN_SECRET_TOKEN_PATH = '/run/malm-plan/claude/oauth-token';

/** The in-sandbox file a local Docker trial uploads each plan kind's login to. */
const CLAUDE_PLAN_LOGIN_PATH = '/run/malm-plan/claude/oauth-token';
const CHATGPT_PLAN_LOGIN_PATH = '/run/malm-plan/chatgpt/auth.json';

const planLoginPath = (plan: PlanAuth) =>
  plan === 'claude-plan' ? CLAUDE_PLAN_LOGIN_PATH : CHATGPT_PLAN_LOGIN_PATH;

/** The mount path a plan agent reads, for a Kubernetes Secret or a local upload file. */
export const planMounts = (input: WriteJobInput, plan: PlanAuth | null) => {
  if (input.planLogin) {
    return plan === 'claude-plan'
      ? { claude: planLoginPath('claude-plan') }
      : { codex: planLoginPath('chatgpt-plan') };
  }
  return input.kubernetes?.plan_auth !== undefined ? { claude: CLAUDE_PLAN_SECRET_TOKEN_PATH } : {};
};

/** The delivered login file for the agent this plan runs, if the run delivers one. */
export const planLoginForAgent = (input: WriteJobInput, plan: PlanAuth | null, agent: EvalAgent) =>
  input.planLogin && plan !== null && planAuthKind(plan) === agent.kind
    ? input.planLogin.file
    : undefined;

/** A plan trial needs an agent of that plan's kind to carry its login. */
export const assertPlanAgents = (input: WriteJobInput, plan: PlanAuth | null) => {
  if (plan && !input.config.agents.some((agent) => agent.kind === planAuthKind(plan))) {
    throw new Error(
      `${planDisplayName(plan)} plan authentication requires an evaluation with at least one ${planAgentName(plan)} agent.`,
    );
  }
};

/** A cloud Kubernetes run needs controller-owned private TLS model forwarding. */
export const cloudForwardingMissing = (input: WriteJobInput) => {
  const cloud = input.kubernetes;
  if (!cloud || cloud.namespace === 'malm-rehearsal') {
    return false;
  }
  const forwarded =
    Boolean(cloud.controller_managed) &&
    Boolean(cloud.model_gateway) &&
    Boolean(cloud.model_ca) &&
    !cloud.allow_fixture &&
    Boolean(input.modelCredentials?.length);
  return !forwarded;
};

/** A plan trial and a cloud Kubernetes run have the dependencies the job cannot infer. */
export const assertLaunchable = (
  input: WriteJobInput,
  plan: PlanAuth | null,
  profile: TaskEnforcement | undefined,
) => {
  assertPlanAgents(input, plan);
  if (input.kubernetes && !profile) {
    throw new Error('Kubernetes evaluation requires its bounded task profile.');
  }
  if (cloudForwardingMissing(input)) {
    throw new Error(
      'Cloud Kubernetes execution requires controller-owned private TLS model forwarding.',
    );
  }
};

/** The security profile the trial receives, derived only when the caller left it open. */
export const jobSecurityProfile = async (
  input: WriteJobInput,
  profile: TaskEnforcement | undefined,
): Promise<SecurityProfile> => {
  const securityProfile = nativeSecurityProfileSchema.parse(
    input.securityProfile ??
      (input.kubernetes
        ? 'apparmor-v1'
        : profile
          ? await readTrialSecurityProfile()
          : 'internal-local-v1'),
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
