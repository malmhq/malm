import { CliError } from '../errors.ts';
import { recordWrite } from '../presentation.ts';
import { ZodError, type z } from 'zod';
import { createHttpClient, readHttpBody } from '@malm/http-client';
import {
  accountIdentitySchema,
  apiErrorResponseSchema,
  cliVersionUnsupportedCode,
  parseJson,
} from '@malm/contracts';
import type { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { apiKeySchema } from './account.schema.ts';
import { responseListSchema, responseObjectSchema } from './client.schema.ts';
import {
  apiClientError,
  apiRequestUrl,
  encodeRequestBody,
  readTraceparent,
  requestInit,
  type ApiRequestOptions,
  type PreparedRequest,
} from './api-request.ts';
import { currentApiKey, hasKeyRefresh, refreshSpentKey } from './key-refresh.ts';

export { apiClientError, cliVersionHeaders, credentialHeaders } from './api-request.ts';
export { registerKeyRefresh } from './key-refresh.ts';

const isBareOrigin = (url: URL) =>
  !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;

const isAcceptableOrigin = (url: URL, allowLoopback: boolean) => {
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return (
    isBareOrigin(url) &&
    (url.protocol === 'https:' || (allowLoopback && loopback && url.protocol === 'http:'))
  );
};

const parsedOrigin = (value: string | undefined, allowLoopback: boolean) => {
  try {
    const url = value ? new URL(value) : undefined;
    return url && isAcceptableOrigin(url, allowLoopback) ? url.origin : undefined;
  } catch {
    return undefined;
  }
};

export const apiOrigin = (value: string | undefined, allowLoopback: boolean): string => {
  const origin = parsedOrigin(value, allowLoopback);
  if (origin === undefined) {
    throw apiClientError(
      'ORIGIN_INVALID',
      'Select an HTTPS API origin without a path or credentials.',
    );
  }
  return origin;
};

type ApiErrorBody = z.infer<typeof apiErrorResponseSchema>['error'];

const rejectionDetails = (status: number, response: ApiErrorBody | undefined) => ({
  ...response?.details,
  status,
  ...(response ? { request_id: response.request_id } : {}),
});

const rejectionText = (response: ApiErrorBody | undefined) => ({
  code: response?.code ?? 'API_RESPONSE_REJECTED',
  message: response?.message ?? 'The API rejected the request without a valid error response.',
  hint:
    response?.hint ?? 'Check the API origin and current operation state before retrying a write.',
});

const rejectionFields = (status: number, response: ApiErrorBody | undefined) => ({
  ...rejectionText(response),
  retryable: response?.retryable ?? false,
  details: rejectionDetails(status, response),
});

export class ApiHttpError extends CliError {
  constructor(
    readonly status: number,
    readonly retryAfter?: string,
    readonly response?: ApiErrorBody,
  ) {
    super(rejectionFields(status, response), 'external');
  }
}

/** Preserve only validated, bounded API error fields; never expose arbitrary response bytes. */
export const rejectedApiResponse = async (
  status: number,
  retryAfter: string | undefined,
  body: Readable,
) => {
  try {
    const bytes = await readHttpBody(body, 65536);
    const parsed = apiErrorResponseSchema.safeParse(parseJson(bytes.toString('utf8')));
    return new ApiHttpError(status, retryAfter, parsed.success ? parsed.data.error : undefined);
  } catch {
    return new ApiHttpError(status, retryAfter);
  }
};

const isRetryable = (error: unknown, retries: number): error is ApiHttpError =>
  error instanceof ApiHttpError &&
  (error.status === 429 || (error.status === 503 && error.response?.retryable === true)) &&
  retries !== 3;

const retrySeconds = (error: ApiHttpError) => {
  if (error.retryAfter !== undefined) {
    return Number(error.retryAfter);
  }
  return error.status === 503 ? 5 : 1;
};

/** Milliseconds to wait before retrying, or undefined when the error must surface. */
const retryDelayMs = (error: unknown, retries: number) => {
  if (!isRetryable(error, retries)) {
    return undefined;
  }
  const seconds = retrySeconds(error);
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= 5
    ? Math.max(250, seconds * 1000)
    : undefined;
};

export const retryApiRead = async <T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
  for (let retries = 0; ; retries++) {
    signal?.throwIfAborted();
    try {
      return await read();
    } catch (error) {
      const wait = retryDelayMs(error, retries);
      if (wait === undefined) {
        throw error;
      }
      await delay(wait, undefined, { signal });
    }
  }
};

/** Where an API request goes: the API origin, the organization key and the request path. */
export type ApiTarget = { origin: string; key: string; path: string };

export const readApiJson = async <T extends z.ZodType>(
  target: ApiTarget,
  schema: T,
  {
    maxBytes = 65536,
    signal,
    headers,
  }: { maxBytes?: number; signal?: AbortSignal; headers?: Record<string, string> } = {},
): Promise<z.infer<T>> =>
  requestApiJson(target, schema, {
    maxBytes,
    ...(signal ? { signal } : {}),
    ...(headers ? { headers } : {}),
  });

const withoutKeys = (value: unknown, path: PropertyKey[], keys: string[]): unknown => {
  const [step, ...rest] = path;
  const list = responseListSchema.safeParse(value);
  if (list.success) {
    return list.data.map((item, index) => (index === step ? withoutKeys(item, rest, keys) : item));
  }
  const entries = Object.entries(responseObjectSchema.parse(value));
  return Object.fromEntries(
    step === undefined
      ? entries.filter(([key]) => !keys.includes(key))
      : entries.map(([key, item]) => [key, key === step ? withoutKeys(item, rest, keys) : item]),
  );
};

/** A newer server may add response fields: drop what the schema does not know, then check the rest. */
const parseResponse = <T extends z.ZodType>(schema: T, body: unknown): z.infer<T> => {
  const result = schema.safeParse(body);
  if (result.success) {
    return result.data;
  }
  const unknown = result.error.issues.filter((issue) => issue.code === 'unrecognized_keys');
  if (!unknown.length) {
    throw result.error;
  }
  let known = body;
  for (const { path, keys } of unknown) {
    known = withoutKeys(known, path, keys);
  }
  return parseResponse(schema, known);
};

/** An older server says no version: it shows in what it lacks, and for the preview in that alone. */
const fromOlderServer = ({ issues }: ZodError) =>
  issues.some((issue) => issue.path.includes('harness')) ||
  issues.every((issue) => issue.path.some((key) => key === 'fix' || key === 'models_not_checked'));
const responseMismatch = (error: unknown) =>
  error instanceof ZodError && fromOlderServer(error)
    ? {
        message: 'The server is older than this CLI and must be upgraded.',
        hint: 'Upgrade the server, then repeat the command: run malm server up for a local server, or ask the operator of a hosted or shared server. Nothing needs to change on this machine.',
      }
    : {
        message: 'The API response does not match this CLI’s required format.',
        hint: 'Ask the operator to check that the CLI, API and worker releases are compatible, or investigate a server response defect. Do not change credentials or create replacement requests to resolve this error.',
      };

const parseApiBody = <T extends z.ZodType>(
  schema: T,
  bytes: Buffer,
  request: PreparedRequest,
): z.infer<T> => {
  try {
    return parseResponse(schema, parseJson(bytes.toString('utf8')));
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof ZodError)) {
      throw error;
    }
    throw new CliError({
      code: 'API_RESPONSE_INVALID',
      ...responseMismatch(error),
      retryable: false,
      details: {
        origin: request.origin,
        path: request.path,
        method: request.options.method ?? 'GET',
      },
    });
  }
};

const retryAfterHeader = (headers: Record<string, unknown>) => {
  const value = headers['retry-after'];
  return typeof value === 'string' ? value : undefined;
};

const sendOnce = async <T extends z.ZodType>(
  request: PreparedRequest,
  active: string,
  schema: T,
): Promise<z.infer<T>> => {
  const { origin, url, options } = request;
  const traceparent = readTraceparent();
  const response = await createHttpClient(origin)(
    url.pathname + url.search,
    requestInit(request, { active, traceparent }),
  );
  if (!(options.statuses ?? [200]).includes(response.status)) {
    throw await rejectedApiResponse(
      response.status,
      retryAfterHeader(response.headers),
      response.body,
    );
  }
  const bytes = await readHttpBody(response.body, options.maxBytes ?? 65536);
  // A 204 carries no body; parse `undefined` so a no-content schema works.
  if (response.status === 204) {
    return schema.parse(undefined);
  }
  return parseApiBody(schema, bytes, request);
};

/** The server refuses a spent CLI token before handling the request, so one retry is safe. */
const isSpentCliToken = (error: unknown) =>
  error instanceof ApiHttpError && error.status === 401 && error.code === 'ORG_CLI_TOKEN_INVALID';

/** Send with the current access token; when a device sign-in's token is spent, renew it and send again. */
export const withFreshKey = async <T>(
  key: string,
  send: (active: string) => Promise<T>,
  signal?: AbortSignal,
) => {
  const active = currentApiKey(key);
  try {
    return await send(active);
  } catch (error) {
    if (!hasKeyRefresh(key) || !isSpentCliToken(error)) {
      throw error;
    }
    return send(await refreshSpentKey(key, active, signal));
  }
};

export const requestApiJson = async <T extends z.ZodType>(
  { origin, key, path }: ApiTarget,
  schema: T,
  options: ApiRequestOptions = {},
): Promise<z.infer<T>> => {
  if (!apiKeySchema.safeParse(key).success) {
    throw apiClientError('KEY_INVALID', 'The organization API key is invalid.');
  }
  const url = apiRequestUrl(origin, path);
  const request: PreparedRequest = { origin, path, url, body: encodeRequestBody(options), options };
  const read = async (active: string) => {
    try {
      return await sendOnce(request, active, schema);
    } finally {
      options.stream?.destroy();
    }
  };
  const isRead = (options.method ?? 'GET') === 'GET';
  if (!isRead) {
    recordWrite(origin);
  }
  const send = (active: string) =>
    isRead ? retryApiRead(() => read(active), options.signal) : read(active);
  // A streamed body is consumed by the first send, so it cannot be sent again.
  return options.stream ? send(currentApiKey(key)) : withFreshKey(key, send, options.signal);
};

export const readIdentity = async (
  origin: string,
  key: string,
  {
    signal,
    identityDetails = false,
  }: { signal?: AbortSignal | undefined; identityDetails?: boolean } = {},
): Promise<z.infer<typeof accountIdentitySchema>> => {
  try {
    const identity = await readApiJson({ origin, key, path: '/v1/me' }, accountIdentitySchema, {
      ...(signal ? { signal } : {}),
      ...(identityDetails ? { headers: { 'malm-identity-details': '1' } } : {}),
    });
    if (identity.organization.status !== 'active') {
      throw apiClientError('ORGANIZATION_UNAVAILABLE', 'The organization is not active.');
    }
    return identity;
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    throw apiClientError('IDENTITY_UNAVAILABLE', 'Could not verify the API account securely.');
  }
};

/** A CLI too old for the API must surface the server's install hint, never a resume hint. */
export const unsupportedCliVersion = (error: unknown): error is ApiHttpError =>
  error instanceof ApiHttpError && error.code === cliVersionUnsupportedCode;
