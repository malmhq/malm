import { ApiError } from '@malm/contracts';
import type { z } from 'zod';
import {
  deviceCodeResponseSchema,
  deviceTokenResponseSchema,
  opencodeOrganizationsSchema,
} from './opencode-device.schema.ts';

/**
 * OpenCode's own device sign-in (anomalyco/opencode, packages/core/src/plugin/provider/opencode.ts).
 * The host is fixed here: no request can name another one.
 */
const origin = 'https://opencode.ai';
const console = `${origin}/console`;
const clientId = 'opencode-cli';
const timeoutMs = 10_000;

export const opencodeUnavailable = () =>
  new ApiError({
    status: 502,
    code: 'OPENCODE_UNAVAILABLE',
    message: 'OpenCode could not be reached. Try again.',
  });

const failing = (status: number) => status >= 500 || status === 429;

/** One call; the response body never reaches an error or a log. */
const call = async <T extends z.ZodType>(
  path: string,
  schema: T,
  { body, token }: { body?: Record<string, unknown>; token?: string },
): Promise<z.infer<T>> => {
  let json: unknown;
  try {
    const response = await fetch(`${console}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': 'malm',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    // An error body from a failing or throttling server says nothing about the sign-in.
    if (failing(response.status)) {
      throw opencodeUnavailable();
    }
    json = await response.json();
  } catch {
    throw opencodeUnavailable();
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw opencodeUnavailable();
  }
  return parsed.data;
};

/** The link a person opens, refused unless it is an https page of opencode.ai itself. */
const verificationLink = (value: string): string => {
  const url = URL.parse(value, `${console}/`);
  if (url?.origin !== origin || url.username !== '' || url.password !== '') {
    throw opencodeUnavailable();
  }
  return url.href;
};

export const requestDeviceCode = async () => {
  const device = await call('/auth/device/code', deviceCodeResponseSchema, {
    body: { client_id: clientId, supports_org_scope: true },
  });
  return { ...device, verification_uri: verificationLink(device.verification_uri_complete) };
};

export const requestDeviceToken = (deviceCode: string) =>
  call('/auth/device/token', deviceTokenResponseSchema, {
    body: {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: deviceCode,
      client_id: clientId,
    },
  });

/** The workspace OpenCode itself picks when the token names none: the first by name. */
export const firstWorkspace = async (token: string): Promise<string | null> => {
  const organizations = await call('/api/orgs', opencodeOrganizationsSchema, { token });
  const [first] = organizations.toSorted(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  return first?.id ?? null;
};
