import { isErrorCode } from '../../error-codes.ts';
import type { z } from 'zod';
import type { evaluationSetupConfigSchema } from '@malm/eval-contracts';
import type { setupOperationSchema } from '../evals/setup/setup.schema.ts';
import { starterChoices } from '../evals/setup/starter.ts';

type PendingOperation = z.infer<typeof setupOperationSchema>;

/** What `status` tells the agent to do next, with the command when there is one. */
export type SetupStep = { next: string; argv: string[] | null };

export type SetupStepState = {
  lockError: string | null;
  scopeError: string | null;
  config: z.infer<typeof evaluationSetupConfigSchema> | null;
  retained: boolean;
  pendingOperation: PendingOperation | null;
  pendingMatches: boolean;
  validationCode: string | undefined;
  prefix: string[];
  path: string;
  pendingPath: string;
};

/** A step that stops synchronization, or `undefined` when nothing blocks it. */
export const blockedStep = (state: SetupStepState): SetupStep | undefined => {
  if (state.lockError) {
    return {
      argv: null,
      next: 'Preserve the unreadable setup lock entry and resolve it before synchronization.',
    };
  }
  if (state.scopeError) {
    return {
      argv: null,
      next: state.pendingOperation
        ? `The selected account differs from the retained setup. Use the original origin and organization recorded in ${state.pendingPath} before recovery.`
        : 'Select a valid API origin, profile and organization before continuing.',
    };
  }
  if (state.retained && !state.config) {
    return {
      argv: null,
      next: 'Restore the original configuration for the retained setup; do not initialize a replacement draft.',
    };
  }
  if (state.pendingOperation && !state.pendingMatches) {
    return {
      argv: null,
      next: 'Restore the original configuration before resuming the retained setup. Do not edit or delete its lock entry.',
    };
  }
  return undefined;
};

const resumeStep = (operation: PendingOperation, prefix: string[], path: string): SetupStep => {
  if (operation.evaluation_id) {
    return {
      argv: [
        ...prefix,
        'eval',
        'setup',
        '--config',
        path,
        ...operation.files.flatMap((file) => ['--input', file.path]),
        '--resume',
        '--evaluation',
        operation.evaluation_id,
      ],
      next: 'Resume the retained request with its original configuration and inputs. Resume verifies their hashes; status has not rechecked input bytes.',
    };
  }
  return {
    argv: [...prefix, 'eval', 'list'],
    next: 'Definition creation may already have succeeded. Locate it with eval list, then resume the original setup with --resume --evaluation <id> and the original inputs. Do not create a replacement.',
  };
};

const configurationStep = (
  validationCode: string | undefined,
  prefix: string[],
  path: string,
): SetupStep => {
  if (isErrorCode(validationCode, 'LOCAL_FILE_MISSING')) {
    return {
      argv: [...prefix, 'eval', 'setup', '--init', '--config', path],
      next: `Create an offline starter that matches the product (${starterChoices}), or ask your agent to author eval.json using malm-design-eval.`,
    };
  }
  return { argv: null, next: 'Repair the reported configuration fields before synchronization.' };
};

/** The step once nothing blocks: resume a pending setup, fix the configuration, or verify access. */
export const readyStep = (state: SetupStepState): SetupStep => {
  if (state.pendingOperation) {
    return resumeStep(state.pendingOperation, state.prefix, state.path);
  }
  if (!state.config) {
    return configurationStep(state.validationCode, state.prefix, state.path);
  }
  return {
    argv: [...state.prefix, 'whoami'],
    next: 'Review the configuration and inputs, then verify account access with whoami before synchronization or preview. Status has not checked credentials, input bytes or the cloud revision.',
  };
};
