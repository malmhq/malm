import { z } from 'zod';

/** What the user sees after the code check or a decision. */
export type DeviceScreen =
  | 'success'
  | 'cancelled'
  | 'expired'
  | 'invalid'
  | 'rateLimited'
  | 'otherAccount'
  | 'noOrganization'
  | 'failed';

export interface DeviceOrganization {
  id: string;
  name: string;
}

export type DeviceDecision = 'approve' | 'deny';

const STATUS_APPROVED = 'approved';
const STATUS_DENIED = 'denied';
const HTTP_UNAUTHORIZED = 401;
const HTTP_TOO_MANY_REQUESTS = 429;

// The device status endpoint omits `client_id` when another account claimed the code.
const deviceStatusSchema = z.object({
  status: z.string(),
  client_id: z.string().optional(),
});
const errorBodySchema = z.object({ error: z.string().optional() });
const organizationListSchema = z.array(z.object({ id: z.string(), name: z.string() }));

const ERROR_EXPIRED = 'expired_token';
const ERROR_ACCESS_DENIED = 'access_denied';
const ERROR_INVALID_REQUEST = 'invalid_request';
const ERROR_NO_ORGANIZATION = ['ORG_NOT_SELECTED', 'ORG_MEMBERSHIP_REQUIRED'];

const readJson = async (response: Response): Promise<object> => {
  try {
    return z.looseObject({}).parse(await response.json());
  } catch {
    return {};
  }
};

const readError = async (response: Response) =>
  errorBodySchema.parse(await readJson(response)).error;

/** Claims the code for the signed-in user. `signedOut` means the session is gone. */
export const claimDeviceCode = async (
  apiAddress: string,
  code: string,
): Promise<'approve' | 'signedOut' | DeviceScreen> => {
  const response = await fetch(
    `${apiAddress}/api/auth/device?${new URLSearchParams({ user_code: code })}`,
    {
      credentials: 'include',
    },
  );
  if (response.status === HTTP_UNAUTHORIZED) {
    return 'signedOut';
  }
  if (response.status === HTTP_TOO_MANY_REQUESTS) {
    return 'rateLimited';
  }
  if (!response.ok) {
    return (await readError(response)) === ERROR_EXPIRED ? 'expired' : 'invalid';
  }
  const device = deviceStatusSchema.parse(await readJson(response));
  if (device.status === STATUS_APPROVED) {
    return 'success';
  }
  if (device.status === STATUS_DENIED) {
    return 'cancelled';
  }
  return device.client_id === undefined ? 'otherAccount' : 'approve';
};

export const listOrganizations = async (
  apiAddress: string,
): Promise<DeviceOrganization[] | 'signedOut' | DeviceScreen> => {
  const response = await fetch(`${apiAddress}/api/auth/organization/list`, {
    credentials: 'include',
  });
  if (response.status === HTTP_UNAUTHORIZED) {
    return 'signedOut';
  }
  if (response.status === HTTP_TOO_MANY_REQUESTS) {
    return 'rateLimited';
  }
  return response.ok ? organizationListSchema.parse(await readJson(response)) : 'failed';
};

/** Where `/device` sends a signed-out user: sign-in, then back here with the code kept. */
export const signInHref = (code: string) =>
  `/sign-in?${new URLSearchParams({ redirect: `/device?${new URLSearchParams({ user_code: code })}` })}`;

const decisionScreen = async (response: Response, decision: DeviceDecision) => {
  if (response.ok) {
    return decision === 'approve' ? 'success' : 'cancelled';
  }
  if (response.status === HTTP_TOO_MANY_REQUESTS) {
    return 'rateLimited';
  }
  const error = await readError(response);
  if (error === ERROR_EXPIRED) {
    return 'expired';
  }
  if (error === ERROR_ACCESS_DENIED) {
    return 'otherAccount';
  }
  if (error === ERROR_INVALID_REQUEST) {
    return 'invalid';
  }
  if (error !== undefined && ERROR_NO_ORGANIZATION.some((item) => item === error)) {
    return 'noOrganization';
  }
  return 'failed';
};

export const sendDecision = async (
  apiAddress: string,
  input: { code: string; organizationId: string; decision: DeviceDecision },
): Promise<'signedOut' | DeviceScreen> => {
  const response = await fetch(`${apiAddress}/api/auth/cli/device/${input.decision}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(
      input.decision === 'approve'
        ? { userCode: input.code, organizationId: input.organizationId }
        : { userCode: input.code },
    ),
  });
  return response.status === HTTP_UNAUTHORIZED
    ? 'signedOut'
    : await decisionScreen(response, input.decision);
};
