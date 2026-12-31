import { InvariantError } from '@malm/contracts';
import { flagAnswerSchema } from './remote-flag.schema.ts';

const cacheMs = 30_000;
// Sign-in waits for this answer, so a slow flag service may cost only a moment.
const timeoutMs = 2000;

type FlagService = { endpoint: string; token?: string | undefined };

const readFlag = async ({ endpoint, token }: FlagService, key: string) => {
  const base = endpoint.replace(/\/+$/u, '');
  const response = await fetch(`${base}/ofrep/v1/evaluate/flags/${key}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ context: {} }),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new InvariantError(`The flag service answered HTTP ${String(response.status)}.`);
  }
  return flagAnswerSchema.parse(await response.json()).value ?? false;
};

/**
 * One on/off flag from any service that speaks OFREP, the OpenFeature Remote Evaluation Protocol.
 * It never rejects: a failed read keeps the last answer, which is off until the first one.
 */
export const remoteFlag = (
  service: FlagService,
  key: string,
  onError: (error: unknown) => void,
): (() => Promise<boolean>) => {
  let last = false;
  let current = Promise.resolve(last);
  let staleAt = 0;
  const refresh = async () => {
    try {
      last = await readFlag(service, key);
    } catch (error) {
      onError(error);
    }
    return last;
  };
  return () => {
    if (Date.now() >= staleAt) {
      staleAt = Date.now() + cacheMs;
      current = refresh();
    }
    return current;
  };
};
