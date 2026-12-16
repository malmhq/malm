import type { z } from 'zod';
import type { ExecutionControllerConfig } from './config.schema.ts';

type Check = (config: ExecutionControllerConfig, context: z.RefinementCtx) => void;

const checkLocalInstall: Check = (config, context) => {
  const rehearsal = config.CONTROLLER_REHEARSAL === '1';
  const localInstall = config.CONTROLLER_LOCAL_INSTALL === '1';
  if (localInstall && rehearsal) {
    context.addIssue({
      code: 'custom',
      path: ['CONTROLLER_LOCAL_INSTALL'],
      message:
        'CONTROLLER_LOCAL_INSTALL=1 and CONTROLLER_REHEARSAL=1 are different install modes; set only one.',
    });
  }
};

const checkLocalModelUrl: Check = (config, context) => {
  if (config.CONTROLLER_LOCAL_MODEL_URL && config.CONTROLLER_LOCAL_INSTALL !== '1') {
    context.addIssue({
      code: 'custom',
      path: ['CONTROLLER_LOCAL_MODEL_URL'],
      message: 'CONTROLLER_LOCAL_MODEL_URL is accepted only with CONTROLLER_LOCAL_INSTALL=1.',
    });
  }
};

const rehearsalModelIncomplete = (config: ExecutionControllerConfig) =>
  !config.CONTROLLER_REHEARSAL_INPUTS ||
  !config.CONTROLLER_REHEARSAL_MODEL_URL ||
  !config.CONTROLLER_REHEARSAL_MODEL_KEY;

const checkRehearsalModel: Check = (config, context) => {
  if (config.CONTROLLER_REHEARSAL === '1' && rehearsalModelIncomplete(config)) {
    context.addIssue({
      code: 'custom',
      message: 'Use the complete isolated rehearsal configuration.',
    });
  }
};

/** Cross-field controller configuration rules, in the order their issues are reported. */
export const executionControllerConfigChecks = [
  checkLocalInstall,
  checkLocalModelUrl,
  checkRehearsalModel,
];
