import { analysisAttemptErrorCodes } from './api-error-codes/analysis-attempt.ts';
import { evaluationExecutionErrorCodes } from './api-error-codes/evaluation-execution.ts';
import { platformErrorCodes } from './api-error-codes/platform.ts';
import { trialErrorCodes } from './api-error-codes/trial.ts';

/**
 * Stable public API `error.code` values with their HTTP statuses; the error-code reference is
 * generated from this. Model errors live in `modelErrorCodeSchema`.
 */
export const apiErrorCodes = {
  ...analysisAttemptErrorCodes,
  ...evaluationExecutionErrorCodes,
  ...platformErrorCodes,
  ...trialErrorCodes,
} as const;

export type ApiErrorCode = keyof typeof apiErrorCodes;
