import { sandboxProfile } from '@malm/contracts';
import type { SandboxProvider } from '@malm/contracts';
import { credentialDelivery } from '@malm/eval-contracts';

/**
 * One warning per applicable profile fact; the core reads facts, never provider names. A local
 * provider ends with the server's machine, so it never warns.
 */
export const sandboxFactWarnings = (provider: SandboxProvider, modelKey: boolean): string[] => {
  const profile = sandboxProfile(provider);
  return [
    modelKey && credentialDelivery('api-key', { headerProxy: profile.keepsKeyOut }) === 'delivered'
      ? `The trial, review and analysis agents can read the model key delivered into the ${provider} sandbox. Run evaluations of code you do not trust on a provider that keeps the key out.`
      : null,
    profile.canFindAndDelete
      ? null
      : `Malm cannot find a leftover ${provider} sandbox after a crash. It releases each sandbox through Harbor and records the result as "released, unverified", so one may keep running and billing. Check the ${provider} dashboard and stop any leftover sandbox.`,
    profile.capsLifetime || profile.local
      ? null
      : `Malm cannot cap a ${provider} sandbox's lifetime, so it lives as long as ${provider}'s own default allows. Set an auto-stop at ${provider} so a stuck sandbox ends.`,
  ].filter((warning): warning is string => warning !== null);
};
