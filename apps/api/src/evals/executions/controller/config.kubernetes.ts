import type { ExecutionControllerConfig } from './config.schema.ts';

/** Whether this controller can place Kubernetes work at all; a provider-only install cannot. */
export const controllerKubernetesWork = (config: ExecutionControllerConfig) =>
  Boolean(config.CONTROLLER_COMPUTE_IMAGE);
