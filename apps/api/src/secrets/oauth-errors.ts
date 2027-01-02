import * as oauth from 'oauth4webapi';
import { ApiError, type ApiErrorCode } from '@malm/contracts';
import { ZodError } from 'zod';
import { orgAdminRequired } from '../auth/auth-errors.ts';

const authorizationErrors = {
  SECRET_TOKEN_LIFETIME:
    'The access token cannot cover this execution timeout plus 15 seconds. Use a grant with a longer lifetime or a shorter execution. No eval was replayed.',
  SECRET_HISTORY_FULL:
    'This secret reached its retained-token allowance. Explicitly replace, authorize and rebind future evals; the retained tokens still redact evidence.',
  SECRET_TOKEN_UNSUPPORTED:
    'This secret requires a Bearer access token with a positive expires_in. Proof-of-possession and tokens without an expiry are not supported.',
  SECRET_RECONNECT_REQUIRED:
    'The OAuth grant could not be refreshed. Reconnect with malm secrets replace NAME, then malm secrets authorize NAME --poll, and refresh future eval pins with malm eval setup. No eval was replayed.',
  SECRET_CONSENT_EXPIRED:
    'No live consent session remains. Read secret metadata; start authorization again only if not already authorized. No eval was started.',
  SECRET_REPLACE_REQUIRED:
    'This secret already holds an OAuth grant. Explicitly replace it before requesting new consent; existing pins then require synchronization.',
} satisfies Partial<Record<ApiErrorCode, string>>;
export const denied = (
  code:
    | 'SECRET_AUTHORIZATION_FAILED'
    | keyof typeof authorizationErrors = 'SECRET_AUTHORIZATION_FAILED',
) =>
  new ApiError({
    status: 409,
    code,
    message:
      code === 'SECRET_AUTHORIZATION_FAILED'
        ? 'Secret authorization failed. Check issuer, registered client, scopes and consent. No eval was replayed.'
        : authorizationErrors[code],
  });
/** The browser does not belong to the person who started the sign-in, or they are no longer an admin. */
export class BrowserRefusedError extends Error {}
/** A browser sign-in needs a person who can finish it; keys made before creators were recorded have none. */
export const starterUnknown = () =>
  orgAdminRequired(
    'This API key has no recorded creator, so nobody could finish the browser sign-in. Use a new API key, or sign in with malm login.',
  );
export const oauthDiscoveryUnavailable = (message: string) =>
  new ApiError({ status: 409, code: 'SECRET_OAUTH_DISCOVERY', message });
export const secretChanged = (
  message = 'The secret revision or authorization state changed. Read metadata before retrying.',
) => new ApiError({ status: 409, code: 'SECRET_CHANGED', message });
export const secretNotFound = (
  message = 'Secret not found in this organization.',
  recovery?: Partial<Pick<ApiError, 'details' | 'hint'>>,
) => new ApiError({ status: 404, code: 'SECRET_NOT_FOUND', message, ...recovery });
/**
 * A provider request failed before a usable response: destination policy, DNS,
 * timeout, abort, socket error or an unreadable body. These are authorization
 * failures the user can act on; every other failure is a bug and propagates.
 */
export class OAuthTransportError extends Error {
  constructor(cause: unknown) {
    super('OAuth provider request failed.', { cause });
    this.name = 'OAuthTransportError';
  }
}
const providerErrors = [
  OAuthTransportError,
  // Inside start/complete every schema parse checks provider data (metadata,
  // device and token responses), so a parse failure is the provider's fault.
  ZodError,
  oauth.OperationProcessingError,
  oauth.UnsupportedOperationError,
  oauth.ResponseBodyError,
  oauth.AuthorizationResponseError,
  oauth.WWWAuthenticateChallengeError,
];
export const authorizationError = (error: unknown) => {
  if (error instanceof ApiError) {
    return error;
  }
  if (providerErrors.some((type) => error instanceof type)) {
    return denied();
  }
  return error;
};
