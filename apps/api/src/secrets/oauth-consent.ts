import * as oauth from 'oauth4webapi';
import { ApiError, secretHttpsUrlSchema } from '@malm/contracts';
import { readCredentialsPayload } from './encryption.ts';
import { BrowserRefusedError, denied, starterUnknown } from './oauth-errors.ts';
import {
  oauthGrant,
  requestClientCredentials,
  storeToken,
  type Grant,
  type GrantRequest,
  type OAuthDependencies,
  type Payload,
  type Secret,
} from './oauth-grant.ts';
import { sealCallbackState, sentState } from './oauth-state.ts';

/** Where a browser authorization starts: on Malm, with nothing but ids in the address. */
export const secretOAuthConsentPath = '/v1/orgs/:orgId/secrets/:secretId/oauth/consent';
export const consentLink = (redirectUri: string, orgId: string, secretId: string) =>
  new URL(
    secretOAuthConsentPath.replace(':orgId', orgId).replace(':secretId', secretId),
    redirectUri,
  ).href;

type Session = NonNullable<NonNullable<Payload['oauth']>['session']>;

const liveSession = (retained: Payload) => {
  const session = retained.oauth?.session;
  if (!session || session.expires_at < Date.now()) {
    throw denied('SECRET_CONSENT_EXPIRED');
  }
  return session;
};
const startDeviceAuthorization = async ({ dependencies, persist }: GrantRequest, grant: Grant) => {
  const { metadata, client, authentication, parameters, payload } = grant;
  const result = await oauth.processDeviceAuthorizationResponse(
    metadata,
    client,
    await oauth.deviceAuthorizationRequest(
      metadata,
      client,
      authentication,
      parameters,
      dependencies.settings,
    ),
  );
  const interval = Math.max(1, result.interval ?? 5),
    expires = Date.now() + Math.min(result.expires_in, 900) * 1000;
  const uri = secretHttpsUrlSchema.parse(
    result.verification_uri_complete ?? result.verification_uri,
  );
  await persist({
    ...payload,
    oauth: {
      session: {
        device_code: result.device_code,
        expires_at: expires,
        interval_seconds: interval,
        next_poll_at: Date.now() + interval * 1000,
      },
    },
  });
  return {
    status: 'pending' as const,
    verification_uri: uri,
    user_code: result.user_code,
    interval_seconds: interval,
    expires_at: new Date(expires).toISOString(),
  };
};

const authorizationUrl = async (
  endpoint: string,
  grant: Grant,
  request: { redirectUri: string; state: string; verifier: string },
) => {
  const url = new URL(endpoint);
  for (const [key, value] of grant.parameters) {
    url.searchParams.set(key, value);
  }
  for (const [key, value] of Object.entries({
    client_id: grant.client.client_id,
    response_type: 'code',
    redirect_uri: request.redirectUri,
    state: request.state,
    code_challenge: await oauth.calculatePKCECodeChallenge(request.verifier),
    code_challenge_method: 'S256',
  })) {
    url.searchParams.set(key, value);
  }
  return url;
};
const callbackUnavailable = () =>
  new ApiError({
    status: 503,
    code: 'SECRET_OAUTH_CALLBACK_UNAVAILABLE',
    message:
      'The operator must configure the registered HTTPS OAuth callback URL before browser authorization.',
  });
const startBrowserAuthorization = async (
  { dependencies, row, persist }: GrantRequest,
  grant: Grant,
  userId: string | undefined,
) => {
  const { redirectUri } = dependencies;
  if (!redirectUri || !grant.metadata.authorization_endpoint) {
    throw callbackUnavailable();
  }
  const expires = Date.now() + 600000;
  await persist({
    ...grant.payload,
    oauth: {
      session: {
        user_id: userId,
        nonce: oauth.generateRandomState(),
        verifier: oauth.generateRandomCodeVerifier(),
        expires_at: expires,
      },
    },
  });
  return {
    status: 'pending' as const,
    authorization_url: consentLink(redirectUri, row.org_id, row.id),
    expires_at: new Date(expires).toISOString(),
  };
};

/** A signed-in person and the Malm session of their browser. */
type Browser = { user_id: string; session_id: string };

/** The provider address for the browser of the person who started the sign-in. It saves nothing. */
export const consentUrl = async (
  dependencies: OAuthDependencies,
  row: Secret,
  browser: Browser,
) => {
  const { cipher, redirectUri } = dependencies;
  const session = liveSession(readCredentialsPayload(cipher, row));
  if (session.user_id !== browser.user_id) {
    throw new BrowserRefusedError();
  }
  const grant = await oauthGrant(dependencies, row);
  const { authorization_endpoint: endpoint } = grant.metadata;
  if (!redirectUri || !endpoint) {
    throw callbackUnavailable();
  }
  if (!session.nonce || !session.verifier) {
    throw denied();
  }
  const state = sealCallbackState(cipher, {
    org_id: row.org_id,
    id: row.id,
    revision: row.revision,
    user_id: browser.user_id,
    session_id: browser.session_id,
    nonce: session.nonce,
    expires_at: session.expires_at,
  });
  const url = await authorizationUrl(endpoint, grant, {
    redirectUri,
    state,
    verifier: session.verifier,
  });
  return url.href;
};

/** Start consent for the person asking, or finish a client-credentials grant at once. */
export const beginAuthorization = async (request: GrantRequest, userId?: string) => {
  const { auth } = request.row;
  if (!userId && auth.type === 'oauth2' && auth.flow === 'authorization_code') {
    throw starterUnknown();
  }
  const grant = await oauthGrant(request.dependencies, request.row, true);
  // Reauthorizing a delivered grant requires an explicit credential replacement.
  if (grant.payload.oauth?.access_token) {
    throw denied('SECRET_REPLACE_REQUIRED');
  }
  if (grant.auth.flow === 'client_credentials') {
    const result = await requestClientCredentials(request.dependencies.settings, grant);
    return storeToken(request.persist, grant.payload, result);
  }
  if (grant.auth.flow === 'device_code') {
    return startDeviceAuthorization(request, grant);
  }
  return startBrowserAuthorization(request, grant, userId);
};

const slowDownSeconds = (error: unknown) => {
  if (!(error instanceof oauth.ResponseBodyError)) {
    return undefined;
  }
  if (error.error === 'slow_down') {
    return 5;
  }
  return error.error === 'authorization_pending' ? 0 : undefined;
};

const pollDeviceCode = async (
  { dependencies, persist }: GrantRequest,
  grant: Grant,
  session: Session,
) => {
  const { metadata, client, authentication, parameters, payload } = grant;
  if (!session.device_code) {
    throw denied();
  }
  try {
    const result = await oauth.processDeviceCodeResponse(
      metadata,
      client,
      await oauth.deviceCodeGrantRequest(metadata, client, authentication, session.device_code, {
        ...dependencies.settings,
        additionalParameters: parameters,
      }),
    );
    return { result };
  } catch (error) {
    const slowDown = slowDownSeconds(error);
    if (slowDown === undefined) {
      throw denied();
    }
    const interval = (session.interval_seconds ?? 5) + slowDown;
    await persist({
      ...payload,
      oauth: {
        session: {
          ...session,
          interval_seconds: interval,
          next_poll_at: Date.now() + interval * 1000,
        },
      },
    });
    return { pending: { status: 'pending' as const, interval_seconds: interval } };
  }
};
/** End the sign-in a returned state belongs to, so its code and state are worth nothing. */
export const cancelAuthorization = async (
  { dependencies, row, persist }: GrantRequest,
  query: URLSearchParams,
) => {
  const payload = readCredentialsPayload(dependencies.cipher, row);
  sentState(dependencies.cipher, liveSession(payload), query);
  await persist({ ...payload, oauth: undefined });
};
const exchangeAuthorizationCode = async (
  { dependencies }: GrantRequest,
  grant: Grant,
  { session, query }: { session: Session; query: URLSearchParams | undefined },
) => {
  const { metadata, client, authentication, parameters } = grant;
  const { redirectUri } = dependencies;
  if (!query || !session.verifier || !redirectUri) {
    throw denied();
  }
  const state = sentState(dependencies.cipher, session, query);
  if (query.has('iss') && query.get('iss') !== metadata.issuer) {
    throw denied();
  }
  const response = oauth.validateAuthResponse(metadata, client, query, state);
  return oauth.processAuthorizationCodeResponse(
    metadata,
    client,
    await oauth.authorizationCodeGrantRequest(
      metadata,
      client,
      authentication,
      response,
      redirectUri,
      session.verifier,
      { ...dependencies.settings, additionalParameters: parameters },
    ),
  );
};

/** A device code that is missing or polled too early waits; so does a browser sign-in until its callback. */
const stillPending = (flow: string, session: Session, query?: URLSearchParams) => {
  if (flow === 'authorization_code' && !query) {
    return { status: 'pending' as const };
  }
  return flow === 'device_code' &&
    (!session.device_code || Date.now() < (session.next_poll_at ?? 0))
    ? { status: 'pending' as const, interval_seconds: session.interval_seconds ?? 5 }
    : undefined;
};
/** The live consent session, or an immediate answer when none is needed or due. */
const consentSession = ({ dependencies, row }: GrantRequest, query?: URLSearchParams) => {
  const retained = readCredentialsPayload(dependencies.cipher, row);
  if (row.status !== 'active' || row.auth.type !== 'oauth2') {
    throw denied();
  }
  if (!query && retained.oauth?.access_token) {
    return { answer: { status: 'authorized' as const } };
  }
  const session = liveSession(retained);
  const pending = stillPending(row.auth.flow, session, query);
  return pending ? { answer: pending } : { session };
};
/** Poll a device code or exchange a browser callback code, then store the token. */
export const finishAuthorization = async (request: GrantRequest, query?: URLSearchParams) => {
  const consent = consentSession(request, query);
  if ('answer' in consent) {
    return consent.answer;
  }
  const { session } = consent;
  const grant = await oauthGrant(request.dependencies, request.row);
  if (grant.auth.flow !== 'device_code') {
    const result = await exchangeAuthorizationCode(request, grant, { session, query });
    return storeToken(request.persist, grant.payload, result);
  }
  const polled = await pollDeviceCode(request, grant, session);
  if ('pending' in polled) {
    return polled.pending;
  }
  return storeToken(request.persist, grant.payload, polled.result);
};
