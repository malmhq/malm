import type { ApiErrorCode } from './platform/api-error-codes.ts';
import type { SandboxCapabilities } from './sandbox-capabilities.schema.ts';

/**
 * What a trial needs from the sandbox it runs in. The check compares these
 * requirements with what the selected Harbor environment supports, so a run that
 * cannot be honoured is refused or warned about before any attempt starts.
 */
export const sandboxRequirementNames = [
  'model_key_hidden',
  'sealed_network',
  'prepared_image',
  'lifetime_cap',
] as const;
export type SandboxRequirementName = (typeof sandboxRequirementNames)[number];

/** The sandbox properties a trial depends on. */
export const sandboxCapabilityNames = [
  'model_key_hidden',
  'network_limits',
  'image_builds',
  'lifetime_cap',
] as const;
export type SandboxCapability = (typeof sandboxCapabilityNames)[number];

const supported: SandboxCapabilities = {
  model_key_hidden: 'supported',
  network_limits: 'supported',
  image_builds: 'supported',
  lifetime_cap: 'supported',
};

/** A provider Malm has not run the shared suite on: none of the four is checked. */
const unchecked: SandboxCapabilities = {
  model_key_hidden: 'unverified',
  network_limits: 'unverified',
  image_builds: 'unverified',
  lifetime_cap: 'unverified',
};

/**
 * What each sandbox can enforce, read from Harbor 0.22.0's environment classes
 * and Malm's own provider support. `docker` has no provider proxy, so the model
 * key is delivered inside the container, and it has no provider-side lifetime:
 * a container left by a crash stays until the controller stops it. Every other
 * provider is selectable but unchecked until it passes the shared suite.
 */
const capabilitiesByProvider = new Map<string, SandboxCapabilities>([
  ['kubernetes', supported],
  ['e2b', supported],
  [
    'docker',
    {
      model_key_hidden: 'unsupported',
      network_limits: 'supported',
      image_builds: 'supported',
      lifetime_cap: 'unsupported',
    },
  ],
]);

/** The capabilities of one sandbox; a provider Malm does not know is unchecked. */
export const sandboxCapabilitiesFor = (provider: string): SandboxCapabilities =>
  capabilitiesByProvider.get(provider) ?? unchecked;

/** A provider that cannot do a job is refused; one Malm has not checked is warned about. */
export const sandboxNetworkPolicyUnsupported =
  'SANDBOX_NETWORK_POLICY_UNSUPPORTED' satisfies ApiErrorCode;
export type SandboxRefusalCode = typeof sandboxNetworkPolicyUnsupported;
export type SandboxWarningCode =
  | 'SANDBOX_CAPABILITY_UNVERIFIED'
  | 'SANDBOX_IMAGE_BUILD_UNAVAILABLE'
  | 'SANDBOX_LIFETIME_UNBOUNDED'
  | 'SANDBOX_MODEL_KEY_EXPOSED';

export type SandboxCapabilityFinding =
  | { level: 'refuse'; code: SandboxRefusalCode; message: string; hint: string }
  | { level: 'warn'; code: SandboxWarningCode; message: string; hint: string };

type SandboxRequirement = {
  capability: SandboxCapability;
  /** Read after "cannot" in a refusal, and after "can" in an unchecked warning. */
  subject: string;
  /** Added after the standard sentence when the sandbox can still run the trial. */
  note?: string;
  hint: string;
};

type RefusalRequirement = SandboxRequirement & { level: 'refuse'; code: SandboxRefusalCode };
type WarningRequirement = SandboxRequirement & { level: 'warn'; code: SandboxWarningCode };

const sandboxRequirements: Record<SandboxRequirementName, RefusalRequirement | WarningRequirement> =
  {
    model_key_hidden: {
      capability: 'model_key_hidden',
      subject: 'keep the model key out of the sandbox',
      level: 'warn',
      code: 'SANDBOX_MODEL_KEY_EXPOSED',
      note: 'Malm delivers the key inside the sandbox instead.',
      hint: 'Run untrusted evaluations on a sandbox that keeps the key out; malm sandboxes list marks the verified ones.',
    },
    sealed_network: {
      capability: 'network_limits',
      subject: 'keep the trial network closed (settings.network "sealed")',
      level: 'refuse',
      code: 'SANDBOX_NETWORK_POLICY_UNSUPPORTED',
      hint: 'Set settings.network to "public" and run malm eval setup again, or run this evaluation on a sandbox that can seal the network.',
    },
    prepared_image: {
      capability: 'image_builds',
      subject: 'build the prepared image',
      level: 'warn',
      code: 'SANDBOX_IMAGE_BUILD_UNAVAILABLE',
      hint: 'Choose a sandbox that builds images; malm sandboxes list marks the verified ones.',
    },
    lifetime_cap: {
      capability: 'lifetime_cap',
      subject: 'bound a sandbox’s lifetime',
      level: 'warn',
      code: 'SANDBOX_LIFETIME_UNBOUNDED',
      note: 'A sandbox left behind by a crash stays until the controller finds and removes it.',
      hint: 'Stop a run you no longer need, so no sandbox outlives it.',
    },
  };

const messageFor = (provider: string, requirement: SandboxRequirement): string =>
  `The ${provider} sandbox cannot ${requirement.subject}.${requirement.note ? ` ${requirement.note}` : ''}`;

const refusal = (provider: string, requirement: RefusalRequirement): SandboxCapabilityFinding => ({
  level: 'refuse',
  code: requirement.code,
  message: messageFor(provider, requirement),
  hint: requirement.hint,
});

const warning = (provider: string, requirement: WarningRequirement): SandboxCapabilityFinding => ({
  level: 'warn',
  code: requirement.code,
  message: messageFor(provider, requirement),
  hint: requirement.hint,
});

const uncheckedWarning = (
  provider: string,
  subjects: readonly string[],
): SandboxCapabilityFinding => ({
  level: 'warn',
  code: 'SANDBOX_CAPABILITY_UNVERIFIED',
  message: `Malm has not verified that the ${provider} sandbox can ${subjects.join(', ')}.`,
  hint: `Run this evaluation on a verified sandbox, or accept that Malm cannot guarantee these on ${provider}; malm sandboxes list marks the verified ones.`,
});

/**
 * One requirement against one sandbox: no finding when it is supported, a refusal
 * or warning when it is not, and nothing yet when Malm has not checked it.
 */
const requirementFinding = (
  provider: string,
  name: SandboxRequirementName,
  capabilities: SandboxCapabilities,
): { finding?: SandboxCapabilityFinding; unchecked?: string } => {
  const requirement = sandboxRequirements[name];
  const support = capabilities[requirement.capability];
  if (support === 'supported') {
    return {};
  }
  if (support === 'unverified' && requirement.level === 'warn') {
    return { unchecked: requirement.subject };
  }
  return {
    finding:
      requirement.level === 'refuse'
        ? refusal(provider, requirement)
        : warning(provider, requirement),
  };
};

export type SandboxCapabilityInput = {
  provider: string;
  capabilities: SandboxCapabilities;
  requirements: readonly SandboxRequirementName[];
};

/**
 * The pure capability check: eval requirements against one sandbox's
 * capabilities. A requirement the sandbox cannot meet is refused or warns. One
 * Malm has not checked warns too, except a sealed network, which is refused:
 * a sandbox that turns out to be open would break the promise the eval was
 * written against.
 */
export const checkSandboxCapabilities = ({
  provider,
  capabilities,
  requirements,
}: SandboxCapabilityInput): SandboxCapabilityFinding[] => {
  const findings: SandboxCapabilityFinding[] = [];
  const uncheckedSubjects: string[] = [];
  for (const name of requirements) {
    const result = requirementFinding(provider, name, capabilities);
    if (result.finding !== undefined) {
      findings.push(result.finding);
    }
    if (result.unchecked !== undefined) {
      uncheckedSubjects.push(result.unchecked);
    }
  }
  if (uncheckedSubjects.length > 0) {
    findings.push(uncheckedWarning(provider, uncheckedSubjects));
  }
  return findings;
};

/** The same check for the named provider, using the capability table above. */
export const sandboxFindings = (
  provider: string,
  requirements: readonly SandboxRequirementName[],
): SandboxCapabilityFinding[] =>
  checkSandboxCapabilities({
    provider,
    capabilities: sandboxCapabilitiesFor(provider),
    requirements,
  });
