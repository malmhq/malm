import { ApiError } from '@malm/contracts';
import { claudeOauthTokenPattern } from '@malm/eval-contracts';
import type { z } from 'zod';
import type { ClaudeClient } from './claude-client.schema.ts';
import { deviceAuthorizationSchema, tokenResponseSchema } from './claude-device.schema.ts';
import { parsedOr, providerRequest, type PlanProvider } from './plan-provider.ts';

const anthropicUnavailable = () =>
  new ApiError({
    status: 502,
    code: 'PLAN_SIGN_IN_UNAVAILABLE',
    message: 'Anthropic could not be reached. Try again.',
  });

const call = async <T extends z.ZodType>(url: string, schema: T, form: Record<string, string>) => {
  const { json } = await providerRequest(url, { form }, anthropicUnavailable);
  return parsedOr(schema, json, anthropicUnavailable);
};

/** The link a person opens, refused unless it is a page of the approved https origin. */
const verificationLink = (value: string, origin: string): string => {
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || url.origin !== origin || url.username || url.password) {
    throw anthropicUnavailable();
  }
  return url.href;
};

/** The value a `claude-plan` secret holds, by the same rule as the CLI's. */
const planValue = (token: string): string => {
  if (!claudeOauthTokenPattern.test(token)) {
    throw anthropicUnavailable();
  }
  return token;
};

/** Without a configured client the sign-in is off: it fails before any request is made. */
const configured = (client: ClaudeClient | undefined): ClaudeClient => {
  if (!client) {
    throw new ApiError({
      status: 501,
      code: 'PLAN_SIGN_IN_UNAVAILABLE',
      message: "Claude sign-in isn't set up on this server.",
      hint: 'Use an Anthropic API key, or run malm ai-providers add claude-plan.',
    });
  }
  return client;
};

/** The standard device sign-in (RFC 8628) with the server's configured client. */
export const claudeProvider = (client: ClaudeClient | undefined): PlanProvider => ({
  start: async () => {
    const { clientId, scope, deviceAuthorizationUrl, verificationOrigin } = configured(client);
    const device = await call(deviceAuthorizationUrl, deviceAuthorizationSchema, {
      client_id: clientId,
      scope,
    });
    return {
      pending: device.device_code,
      user_code: device.user_code,
      verification_uri: verificationLink(
        device.verification_uri_complete ?? device.verification_uri,
        verificationOrigin,
      ),
      expiresAt: new Date(Date.now() + device.expires_in * 1000),
      interval: device.interval,
    };
  },
  poll: async (deviceCode) => {
    const { clientId, tokenUrl } = configured(client);
    const token = await call(tokenUrl, tokenResponseSchema, {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: deviceCode,
      client_id: clientId,
    });
    if ('access_token' in token) {
      const lifetime = token.expires_in;
      const expiresAt = lifetime === undefined ? undefined : new Date(Date.now() + lifetime * 1000);
      return {
        status: 'approved',
        login: () =>
          Promise.resolve().then(() => ({ value: planValue(token.access_token), expiresAt })),
      };
    }
    if (token.error === 'authorization_pending' || token.error === 'slow_down') {
      return { status: 'pending', slowDown: token.error === 'slow_down' };
    }
    if (token.error === 'access_denied') {
      return { status: 'denied' };
    }
    if (token.error === 'expired_token') {
      return { status: 'expired' };
    }
    throw anthropicUnavailable();
  },
});
