import { parseJson } from '@malm/contracts';
import type { z } from 'zod';

/** A login the provider approved, ready to save. */
export type PlanLogin = {
  value: string;
  expiresAt?: Date | undefined;
  planType?: string | undefined;
};

export type PollResult =
  | { status: 'pending'; slowDown: boolean }
  | { status: 'denied' | 'expired' }
  /** The device code is spent from here on, so a failed `login` ends the sign-in. */
  | { status: 'approved'; login: () => Promise<PlanLogin> };

/** One provider's device sign-in. `pending` stays on the server, encrypted. */
export type PlanProvider = {
  start: () => Promise<{
    pending: string;
    user_code: string;
    verification_uri: string;
    expiresAt: Date;
    interval: number;
  }>;
  poll: (pending: string) => Promise<PollResult>;
};

type Request = {
  body?: Record<string, unknown>;
  form?: Record<string, string>;
  token?: string;
};

const failing = (status: number) => status >= 500 || status === 429;
const timeoutMs = 10_000;
const maxResponseBytes = 1024 * 1024;

/** Reads at most `maxResponseBytes`; the request's time limit covers the body too. */
const boundedJson = async (response: Response, tooLarge: () => Error): Promise<unknown> => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const body: AsyncIterable<Uint8Array> | Uint8Array[] = response.body ?? [];
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > maxResponseBytes) {
      throw tooLarge();
    }
    chunks.push(chunk);
  }
  return parseJson(Buffer.concat(chunks).toString());
};

const requestInit = ({ body, form, token }: Request): RequestInit => {
  const sent = body ? JSON.stringify(body) : form && new URLSearchParams(form);
  return {
    method: sent ? 'POST' : 'GET',
    headers: {
      accept: 'application/json',
      'user-agent': 'malm',
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(sent ? { body: sent } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  };
};

/** One call to a provider; the response body never reaches an error or a log. */
export const providerRequest = async (
  url: string,
  request: Request,
  unavailable: () => Error,
): Promise<{ status: number; json: unknown }> => {
  try {
    const response = await fetch(url, requestInit(request));
    // An error body from a failing or throttling server says nothing about the sign-in.
    if (failing(response.status)) {
      throw unavailable();
    }
    const json = await boundedJson(response, unavailable);
    return { status: response.status, json };
  } catch {
    throw unavailable();
  }
};

export const parsedOr = <T extends z.ZodType>(
  schema: T,
  value: unknown,
  unavailable: () => Error,
): z.infer<T> => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw unavailable();
  }
  return parsed.data;
};
