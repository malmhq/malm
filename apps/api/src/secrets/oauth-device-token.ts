import * as oauth from 'oauth4webapi';
import { ApiError } from '@malm/contracts';
import { retryAfterMs, withoutVerdict } from '@malm/http-client';
import { denied, OAuthTransportError } from './oauth-errors.ts';
import type { Grant, OAuthDependencies } from './oauth-grant.ts';

/** How much slower to poll an undecided code; undefined when the sign-in was refused. */
const slowDownSeconds = (error: unknown) => {
  // No answer says nothing about the code; an ApiError cause is Malm refusing the address itself.
  if (error instanceof OAuthTransportError && !(error.cause instanceof ApiError)) {
    return 5;
  }
  if (!(error instanceof oauth.ResponseBodyError)) {
    return undefined;
  }
  if (error.error === 'slow_down') {
    return 5;
  }
  return error.error === 'authorization_pending' ? 0 : undefined;
};

type DeviceToken =
  { result: oauth.TokenEndpointResponse } | { slowDownSeconds: number; retryAfterMs: number };

/**
 * Asks the provider once about a device code. A throttled, failing or unreachable provider leaves
 * it undecided, and the next poll comes later (RFC 8628 section 3.5).
 */
export const requestDeviceToken = async (
  settings: OAuthDependencies['settings'],
  { metadata, client, authentication, parameters }: Grant,
  deviceCode: string,
): Promise<DeviceToken> => {
  try {
    const response = await oauth.deviceCodeGrantRequest(
      metadata,
      client,
      authentication,
      deviceCode,
      { ...settings, additionalParameters: parameters },
    );
    if (withoutVerdict(response.status)) {
      return {
        slowDownSeconds: 5,
        retryAfterMs: retryAfterMs(response.headers.get('retry-after')),
      };
    }
    return { result: await oauth.processDeviceCodeResponse(metadata, client, response) };
  } catch (error) {
    const slowDown = slowDownSeconds(error);
    if (slowDown === undefined) {
      throw denied();
    }
    return { slowDownSeconds: slowDown, retryAfterMs: 0 };
  }
};
