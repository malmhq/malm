import type { SandboxRequirementName } from '@malm/contracts';
import type { EvalConfig } from './eval-config.schema.ts';

/**
 * What one saved eval needs from the sandbox it runs in. Every trial needs the
 * model key kept out, its prepared image built, and a bounded sandbox lifetime;
 * only an eval that asks for `settings.network: "sealed"` needs a closed network.
 */
export const sandboxRequirementsFor = (
  config: Pick<EvalConfig, 'settings'>,
): SandboxRequirementName[] => [
  'model_key_hidden',
  'prepared_image',
  'lifetime_cap',
  ...(config.settings.network === 'sealed' ? (['sealed_network'] as const) : []),
];
