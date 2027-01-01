import { setTimeout as sleep } from 'node:timers/promises';
import type { z } from 'zod';
import { createHttpClient, readHttpBody, retryAfterMs, withoutVerdict } from '@malm/http-client';
import { parseJson } from '@malm/contracts';
import { CliError, type CliErrorCode } from '../errors.ts';
import { recordWrite } from '../presentation.ts';
import { cliVersionHeaders } from './client.ts';
import {
  builtInDeviceCodeSchema,
  builtInTokenPairSchema,
  deviceErrorSchema,
} from './device-login.schema.ts';

const loginError = (code: CliErrorCode, message: string) =>
  new CliError({
    code,
    message,
    hint: 'Check the selected Malm API and run malm login again.',
  });

const BUILT_IN_CLIENT_ID = 'malm-cli';
/** `slow_down` widens the poll interval by five seconds, as RFC 8628 requires. */
const SLOW_DOWN_MILLISECONDS = 5000;

/** A saved built-in login: the pair the device grant issued and when it stops working. */
type DeviceTokens = {
  access_token: string;
  refresh_token: string;
  access_expires_at: string;
};

/** The saved form of a pair the device grant just issued or refreshed. */
const toDeviceTokens = (pair: z.infer<typeof builtInTokenPairSchema>): DeviceTokens => ({
  access_token: pair.access_token,
  refresh_token: pair.refresh_token,
  access_expires_at: new Date(Date.now() + pair.expires_in * 1000).toISOString(),
});

const loginCodeExpired = () =>
  new CliError({
    code: 'DEVICE_CODE_EXPIRED',
    message: 'The login code expired. Run malm login again.',
    hint: 'Start a new sign-in to get a fresh code.',
  });

const loginCancelled = () =>
  new CliError({
    code: 'LOGIN_CANCELLED',
    message: 'Login was cancelled.',
    hint: 'Run malm login again when you are ready.',
    exitCode: 130,
  });

type DeviceReply = { status: number; body: unknown; retryAfterMs: number };
type DevicePost = (
  path: string,
  body: Record<string, string>,
  abort?: AbortSignal,
) => Promise<DeviceReply>;

const devicePoster =
  (client: ReturnType<typeof createHttpClient>): DevicePost =>
  async (path, body, abort) => {
    const response = await client(path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...cliVersionHeaders() },
      timeoutMs: 10000,
      ...(abort ? { signal: abort } : {}),
    });
    const text = (await readHttpBody(response.body, 65536)).toString('utf8');
    let parsed: unknown;
    try {
      parsed = text.length === 0 ? undefined : parseJson(text);
    } catch {
      parsed = undefined;
    }
    return {
      status: response.status,
      body: parsed,
      retryAfterMs: retryAfterMs(String(response.headers['retry-after'] ?? '')),
    };
  };

/** Requests the device code; `undefined` means the API has no built-in auth (404). */
const startDeviceCode = async (post: DevicePost, signal: AbortSignal | undefined) => {
  const start = await post('/api/auth/device/code', { client_id: BUILT_IN_CLIENT_ID }, signal);
  // Only a 404 means "no built-in auth here"; the body need not be ours, so decide
  // before parsing and never let a gateway page hide that answer.
  if (start.status === 404) {
    return undefined;
  }
  if (start.status !== 200) {
    throw loginError(
      'DEVICE_LOGIN_UNAVAILABLE',
      `This API did not start the built-in device login (HTTP ${String(start.status)}).`,
    );
  }
  if (start.body === undefined) {
    throw loginError(
      'DEVICE_LOGIN_UNAVAILABLE',
      'The API answered the device login with an unreadable response.',
    );
  }
  return builtInDeviceCodeSchema.parse(start.body);
};

/**
 * A throttled, failing or unreachable API gave no verdict on the code. That counts as `slow_down`
 * (RFC 8628 section 3.5), and `failure` keeps what happened.
 */
const settlePoll = (reply: Promise<DeviceReply>): Promise<DeviceReply & { failure?: unknown }> => {
  const body = { error: 'slow_down' };
  return reply.then(
    (polled) => {
      const message = `The API answered the device login poll with HTTP ${String(polled.status)}.`;
      return withoutVerdict(polled.status)
        ? { ...polled, body, failure: loginError('DEVICE_LOGIN_UNAVAILABLE', message) }
        : polled;
    },
    (failure: unknown) => ({ status: 0, body, retryAfterMs: 0, failure }),
  );
};

/** Reads a failed poll: `'wait'` and `'slow'` keep polling, everything else throws. */
const pollVerdict = (polled: { status: number; body: unknown }): 'wait' | 'slow' => {
  const decoded = deviceErrorSchema.safeParse(polled.body);
  if (!decoded.success) {
    // A throttled or failed poll is not a verdict on the code; say what happened.
    throw loginError(
      'DEVICE_LOGIN_UNAVAILABLE',
      `The API answered the device login poll with HTTP ${String(polled.status)}.`,
    );
  }
  const { error } = decoded.data;
  if (error === 'authorization_pending') {
    return 'wait';
  }
  if (error === 'slow_down') {
    return 'slow';
  }
  if (error === 'expired_token') {
    throw loginCodeExpired();
  }
  if (error === 'access_denied') {
    throw new CliError({
      code: 'DEVICE_LOGIN_DENIED',
      message: 'Login was denied.',
      hint: 'Run malm login again and approve the code in the browser.',
    });
  }
  throw loginError(
    'DEVICE_LOGIN_REJECTED',
    'The API refused this device code. Run malm login again.',
  );
};

const pollForTokens = async (
  post: DevicePost,
  code: z.infer<typeof builtInDeviceCodeSchema>,
  signal: AbortSignal | undefined,
): Promise<DeviceTokens> => {
  const deadline = Date.now() + code.expires_in * 1000;
  let interval = code.interval * 1000;
  let wait = interval;
  for (;;) {
    await sleep(wait, undefined, signal === undefined ? {} : { signal });
    if (Date.now() >= deadline) {
      throw loginCodeExpired();
    }
    const polled = await settlePoll(
      post(
        '/api/auth/cli/token',
        { device_code: code.device_code, client_id: BUILT_IN_CLIENT_ID },
        signal,
      ),
    );
    if (polled.status === 200) {
      return toDeviceTokens(builtInTokenPairSchema.parse(polled.body));
    }
    if (pollVerdict(polled) === 'slow') {
      interval += SLOW_DOWN_MILLISECONDS;
    }
    wait = Math.max(interval, polled.retryAfterMs);
    // No time is left for another poll, so the last failure stands.
    if ('failure' in polled && Date.now() + wait >= deadline) {
      throw polled.failure;
    }
  }
};

/**
 * Signs in through the server's built-in device grant. Returns `undefined` when the
 * API answers 404, which means built-in auth is not configured for it; every other
 * failure is reported rather than silently falling back to another flow.
 */
export const builtInDeviceLogin = async (
  apiOrigin: string,
  showCode: (url: string, code: string) => void,
  signal?: AbortSignal,
): Promise<DeviceTokens | undefined> => {
  const post = devicePoster(createHttpClient(apiOrigin));
  try {
    const code = await startDeviceCode(post, signal);
    if (code === undefined) {
      return undefined;
    }
    showCode(code.verification_uri, code.user_code);
    return await pollForTokens(post, code, signal);
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    if (signal?.aborted) {
      throw loginCancelled();
    }
    throw loginError('DEVICE_LOGIN_UNAVAILABLE', 'Could not complete the device login.');
  }
};

/**
 * Spends the refresh token once. A rotated family revokes every token on reuse, so
 * the caller must never retry: `invalid_grant` means signing in again. A transient
 * or unreadable failure keeps its own code so a retry does not destroy the sign-in.
 */
export const refreshDeviceTokens = async (
  apiOrigin: string,
  refreshToken: string,
): Promise<DeviceTokens> => {
  try {
    const response = await createHttpClient(apiOrigin)('/api/auth/cli/token/refresh', {
      method: 'POST',
      body: JSON.stringify({ refresh_token: refreshToken }),
      headers: { 'Content-Type': 'application/json', ...cliVersionHeaders() },
      // Generous and never cancelled by the command: a lost answer after rotation spends the family.
      timeoutMs: 30000,
    });
    const text = (await readHttpBody(response.body, 65536)).toString('utf8');
    if (response.status !== 200) {
      let refused: unknown;
      try {
        refused = parseJson(text);
      } catch {
        refused = undefined;
      }
      const decoded = deviceErrorSchema.safeParse(refused);
      if (decoded.success && decoded.data.error === 'invalid_grant') {
        throw new CliError({
          code: 'LOGIN_REFRESH_REJECTED',
          message: 'The saved sign-in can no longer be refreshed.',
          hint: 'Run malm login again.',
        });
      }
      throw new CliError({
        code: 'LOGIN_REFRESH_UNAVAILABLE',
        message: 'Could not refresh the saved sign-in.',
        hint: 'Check the selected Malm API and retry the command.',
        retryable: true,
        details: { status: response.status },
      });
    }
    return toDeviceTokens(builtInTokenPairSchema.parse(parseJson(text)));
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    throw new CliError({
      code: 'LOGIN_REFRESH_UNAVAILABLE',
      message: 'Could not refresh the saved sign-in.',
      hint: 'Check the selected Malm API and retry the command. If it then says the sign-in can no longer be refreshed, run malm login again.',
      retryable: true,
    });
  }
};

/** Ends the saved login's token family. Best effort: an unreachable API is not fatal. */
export const revokeDeviceTokens = async (
  apiOrigin: string,
  refreshToken: string,
): Promise<boolean> => {
  recordWrite(apiOrigin);
  try {
    const response = await createHttpClient(apiOrigin)('/api/auth/cli/logout', {
      method: 'POST',
      body: JSON.stringify({ refresh_token: refreshToken }),
      headers: { 'Content-Type': 'application/json', ...cliVersionHeaders() },
      timeoutMs: 10000,
    });
    await readHttpBody(response.body, 65536);
    return response.status === 200;
  } catch {
    return false;
  }
};
