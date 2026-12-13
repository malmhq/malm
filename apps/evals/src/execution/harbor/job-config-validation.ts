import { nativeSecurityProfileSchema } from './schemas/harbor-evaluation-job.schema.ts';
import { readTrialSecurityProfile } from '../../runtime/container-security.ts';
import type { SecurityProfile, TaskEnforcement, WriteJobInput } from './job-config.types.ts';

/** A plan trial needs a Claude agent to carry its token. */
export const assertPlanAgents = (input: WriteJobInput, planSecret: boolean) => {
  if (planSecret && !input.config.agents.some((agent) => agent.kind === 'claude')) {
    throw new Error(
      'Claude plan authentication requires an evaluation with at least one Claude Code agent.',
    );
  }
};

/** A plan trial needs the dependencies the job cannot infer from its configuration. */
export const assertLaunchable = (input: WriteJobInput, planSecret: boolean) => {
  assertPlanAgents(input, planSecret);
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
