import { ApiError } from '@malm/contracts';

/** Each site may name its own cause; the default is the canonical message for the code. */
export const evaluationRevisionConflict = (message = 'Evaluation has changed.') =>
  new ApiError({ status: 409, code: 'EVALUATION_REVISION_CONFLICT', message });
