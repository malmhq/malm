import { ApiError } from '@malm/contracts';

/** Each site may name its own cause; the default is the canonical message for the code. */
export const trialScopeStale = (message = 'Controller ownership changed.') =>
  new ApiError({ status: 409, code: 'TRIAL_SCOPE_STALE', message });

export const attemptNotStartable = (
  message = 'Trial cannot start under its current ownership or policy.',
) => new ApiError({ status: 409, code: 'ATTEMPT_NOT_STARTABLE', message });

export const executionRequestRetired = (
  message = 'This request is historical. Read its retained evidence.',
) => new ApiError({ status: 409, code: 'EXECUTION_REQUEST_RETIRED', message });
