import {
  evalAgentPlan,
  planCredentials,
  planAgentName,
  planDisplayName,
  type EvalAgent,
} from '@malm/eval-contracts';
import { nativeSecurityProfileSchema } from './schemas/harbor-evaluation-job.schema.ts';
import { readTrialSecurityProfile } from '../../runtime/container-security.ts';
import type { SecurityProfile, TaskEnforcement, WriteJobInput } from './job-config.types.ts';
import { EvaluationError } from '../errors.ts';
import { harborFailures } from './errors.ts';
import { InvariantError } from '@malm/contracts';

/** The mount path a plan agent reads; the sandbox gets the login uploaded there. */
export const planMounts = (input: WriteJobInput, agent: EvalAgent) => {
  const plan = evalAgentPlan(agent);
  return plan === null || !planLoginForAgent(input, agent)
    ? {}
    : plan === 'claude-plan'
      ? { claude: planCredentials[plan].sandboxPath }
      : { codex: planCredentials[plan].sandboxPath };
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
      throw new EvaluationError(
        harborFailures.planLoginNotDelivered(planAgentName(plan), planDisplayName(plan)),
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
    throw new InvariantError('Explicit trial security requires the bounded resource profile.');
  }
  if (input.modelCredentials && !profile) {
    throw new InvariantError(
      'Hosted model forwarding requires a bounded task enforcement profile.',
    );
  }
  return securityProfile;
};

/** The bounded profile and forwarding options must agree with the job's trials. */
export const assertBoundedJob = (input: WriteJobInput, profile: TaskEnforcement | undefined) => {
  if (
    profile &&
    (input.concurrency ?? input.config.settings.concurrency) !== profile.effective_concurrency
  ) {
    throw new InvariantError('Runtime concurrency differs from its task enforcement profile.');
  }
  if (
    input.mcpForwardingUrl &&
    (!profile || input.candidate.kind !== 'mcp-http' || !input.candidate.auth)
  ) {
    throw new InvariantError('OAuth forwarding requires an assigned bounded MCP trial.');
  }
};
