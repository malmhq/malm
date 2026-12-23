import { ApiError } from '@malm/contracts';
import { opencodeGoPlanValue } from '@malm/eval-contracts';
import type { z } from 'zod';
import {
  deviceCodeResponseSchema,
  deviceTokenResponseSchema,
  opencodeOrganizationsSchema,
} from './opencode-device.schema.ts';
import { parsedOr, providerRequest, type PlanProvider } from './plan-provider.ts';

/**
 * OpenCode's own device sign-in (anomalyco/opencode, packages/core/src/plugin/provider/opencode.ts).
 * The host is fixed here: no request can name another one.
 */
const origin = 'https://opencode.ai';
const console = `${origin}/console`;
const clientId = 'opencode-cli';

const opencodeUnavailable = () =>
  new ApiError({
    status: 502,
    code: 'OPENCODE_UNAVAILABLE',
    message: 'OpenCode could not be reached. Try again.',
  });

const call = async <T extends z.ZodType>(
  path: string,
  schema: T,
  request: Parameters<typeof providerRequest>[1],
) => {
  const { json } = await providerRequest(`${console}${path}`, request, opencodeUnavailable);
  return parsedOr(schema, json, opencodeUnavailable);
};

/** The link a person opens, refused unless it is an https page of opencode.ai itself. */
const verificationLink = (value: string): string => {
  const url = URL.parse(value, `${console}/`);
  if (url?.origin !== origin || url.username !== '' || url.password !== '') {
    throw opencodeUnavailable();
  }
  return url.href;
};

const requestDeviceCode = async () => {
  const device = await call('/auth/device/code', deviceCodeResponseSchema, {
    body: { client_id: clientId, supports_org_scope: true },
  });
  return { ...device, verification_uri: verificationLink(device.verification_uri_complete) };
};

const requestDeviceToken = (deviceCode: string) =>
  call('/auth/device/token', deviceTokenResponseSchema, {
    body: {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: deviceCode,
      client_id: clientId,
    },
  });

/** The workspace OpenCode itself picks when the token names none: the first by name. */
const firstWorkspace = async (token: string): Promise<string | null> => {
  const organizations = await call('/api/orgs', opencodeOrganizationsSchema, { token });
  const [first] = organizations.toSorted(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  return first?.id ?? null;
};

/** OpenCode Go: only its own refusal or expiry ends the sign-in. */
export const opencodeGoProvider: PlanProvider = {
  start: async () => {
    const device = await requestDeviceCode();
    return {
      pending: device.device_code,
      user_code: device.user_code,
      verification_uri: device.verification_uri,
      expiresAt: new Date(Date.now() + device.expires_in * 1000),
      interval: device.interval,
    };
  },
  poll: async (deviceCode) => {
    const token = await requestDeviceToken(deviceCode);
    if ('access_token' in token) {
      const expiresAt = new Date(Date.now() + token.expires_in * 1000);
      return {
        status: 'approved',
        login: async () => {
          const workspace = token.org_id ?? (await firstWorkspace(token.access_token));
          const value = opencodeGoPlanValue({ token: token.access_token, workspace });
          return { value, expiresAt };
        },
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
    throw opencodeUnavailable();
  },
};
