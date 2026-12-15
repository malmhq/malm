import { CliError, type CliErrorCode } from '../errors.ts';
import type { Readable } from 'node:stream';
import { traceparentSchema, type JsonValue } from '@malm/contracts';

declare const MALM_CLI_VERSION: string | undefined;

/** Injected at build time; source and tests may omit it, so never send a placeholder. */
export const cliVersionHeaders = (): Record<string, string> => {
  const version = typeof MALM_CLI_VERSION === 'undefined' ? undefined : MALM_CLI_VERSION;
  return version === undefined ? {} : { 'malm-cli-version': version };
};

export const credentialHeaders = (key: string) =>
  key.startsWith('oauth:')
    ? { Authorization: `Bearer ${key.slice(6)}`, 'Malm-Credential-Type': 'oauth' }
    : { Authorization: `Bearer ${key}` };

export const apiClientError = (code: CliErrorCode, message: string): CliError =>
  new CliError({ code, message, hint: 'Check the selected API origin, profile and organization.' });

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  json?: JsonValue;
  stream?: Readable;
  bytes?: number;
  maxBytes?: number;
  statuses?: number[];
  timeoutMs?: number | null;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

/** A request whose path, body and stream length have already been validated. */
export interface PreparedRequest {
  origin: string;
  path: string;
  url: URL;
  body: string | undefined;
  options: ApiRequestOptions;
}

export const apiRequestUrl = (origin: string, path: string) => {
  const url = new URL(path, origin);
  if (
    url.origin !== origin ||
    !path.startsWith('/v1/') ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw apiClientError('REQUEST_INVALID', 'The API request path is invalid.');
  }
  return url;
};

export const encodeRequestBody = (options: ApiRequestOptions) => {
  const body = options.json === undefined ? undefined : JSON.stringify(options.json);
  if (
    (body && options.stream) ||
    (options.stream && (!Number.isSafeInteger(options.bytes) || (options.bytes ?? -1) < 0))
  ) {
    throw apiClientError(
      'REQUEST_INVALID',
      'API request has conflicting bodies or an invalid stream length.',
    );
  }
  return body;
};

export const readTraceparent = () => {
  const trace = traceparentSchema.optional().safeParse(process.env['MALM_TRACEPARENT']);
  if (!trace.success) {
    throw new CliError({
      code: 'TRACE_CONTEXT_INVALID',
      message: 'MALM_TRACEPARENT is not a valid W3C trace context.',
      hint: 'Use a valid traceparent or unset MALM_TRACEPARENT before retrying.',
    });
  }
  return trace.data;
};

const requestHeaders = (
  { options, body }: PreparedRequest,
  credentials: { active: string; traceparent: string | undefined },
) => ({
  ...(options.headers ?? {}),
  ...cliVersionHeaders(),
  ...credentialHeaders(credentials.active),
  Accept: 'application/json',
  ...(credentials.traceparent ? { traceparent: credentials.traceparent } : {}),
  ...(body === undefined
    ? {}
    : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }),
  ...(options.stream
    ? { 'Content-Type': 'application/octet-stream', 'Content-Length': options.bytes ?? 0 }
    : {}),
});

const requestBodyInit = ({ options, body }: PreparedRequest) => {
  if (options.stream) {
    return { body: options.stream, maxRequestBytes: options.bytes ?? 0 };
  }
  return body === undefined ? {} : { body, maxRequestBytes: Buffer.byteLength(body) };
};

const requestTimeoutMs = ({ options }: PreparedRequest) =>
  options.timeoutMs === undefined ? (options.stream ? 60000 : 10000) : options.timeoutMs;

export const requestInit = (
  request: PreparedRequest,
  credentials: { active: string; traceparent: string | undefined },
) => ({
  method: request.options.method ?? 'GET',
  timeoutMs: requestTimeoutMs(request),
  ...(request.options.signal ? { signal: request.options.signal } : {}),
  ...requestBodyInit(request),
  headers: requestHeaders(request, credentials),
});
