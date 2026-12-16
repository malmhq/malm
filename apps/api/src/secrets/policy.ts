import { ApiError } from '@malm/contracts';

/** The one error every unapproved or unavailable credential reports. */
export const secretUnavailable = () =>
  new ApiError({
    status: 409,
    code: 'SECRET_VERSION_UNAVAILABLE',
    message: 'The approved credential version is unavailable.',
  });
