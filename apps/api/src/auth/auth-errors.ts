import { ApiError } from '@malm/contracts';

/** Each site may name its own cause; the default is the canonical message for the code. */
export const orgAuthRequired = (message = 'An organization API key is required.') =>
  new ApiError({ status: 401, code: 'ORG_AUTH_REQUIRED', message });

export const orgAdminRequired = (message = 'An organization admin must perform this action.') =>
  new ApiError({ status: 403, code: 'ORG_ADMIN_REQUIRED', message });
