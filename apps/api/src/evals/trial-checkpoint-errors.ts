import { ApiError } from '@malm/contracts';

/** Each site may name its own cause; the default is the canonical message for the code. */
export const trialCheckpointUnavailable = (message = 'Verified trial evidence is unavailable.') =>
  new ApiError(409, 'TRIAL_CHECKPOINT_UNAVAILABLE', message);

export const trialCheckpointIncomplete = (message = 'Trial checkpoint evidence is incomplete.') =>
  new ApiError(409, 'TRIAL_CHECKPOINT_INCOMPLETE', message);

export const trialCheckpointScopeInvalid = (
  message = 'Trial checkpoint evidence is outside the selected work.',
) => new ApiError(409, 'TRIAL_CHECKPOINT_SCOPE_INVALID', message);
