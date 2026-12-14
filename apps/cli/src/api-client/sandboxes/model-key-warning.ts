import { dockerSandboxProvider } from '@malm/contracts';

/**
 * The warning a run needs when the selected sandbox cannot keep the model key
 * out of the trial. Local Docker has no provider proxy, so the key Malm holds
 * for the trial is delivered into the container where the trial can read it.
 */
export const modelKeyInSandboxWarning = (provider: string): string | null =>
  provider === dockerSandboxProvider
    ? 'Local Docker runs trials in Docker on this machine, and the trial can read the model key delivered to it. Run evaluations of code you do not trust on a hosted sandbox provider.'
    : null;
