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
  planSecret: boolean,
  profile: TaskEnforcement | undefined,
) => {
  assertPlanAgents(input, planSecret);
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
