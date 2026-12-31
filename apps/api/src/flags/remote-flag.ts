import { OFREPProvider } from '@openfeature/ofrep-provider';
import { OpenFeature, StandardResolutionReasons, type Client } from '@openfeature/server-sdk';

const cacheMs = 30_000;
// Sign-in waits for this answer, so a slow flag service may cost only a moment.
const timeoutMs = 2000;

/** The OpenFeature client for any service that speaks OFREP, the OpenFeature Remote Evaluation Protocol. */
export const flagClient = (service: {
  endpoint: string;
  token?: string | undefined;
  timeoutMs?: number;
}): Client => {
  const limit = service.timeoutMs ?? timeoutMs;
  OpenFeature.setProvider(
    new OFREPProvider({
      baseUrl: service.endpoint.replace(/\/+$/u, ''),
      timeoutMs: limit,
      // The provider drops its own timer once the headers arrive; this limit also ends the body read.
      fetchImplementation: (input: string | URL | Request, init?: RequestInit) =>
        fetch(input, {
          ...init,
          signal: AbortSignal.any([
            AbortSignal.timeout(limit),
            ...(init?.signal ? [init.signal] : []),
          ]),
        }),
      ...(service.token ? { headers: [['authorization', `Bearer ${service.token}`]] } : {}),
    }),
  );
  return OpenFeature.getClient();
};

/**
 * One on/off flag, read at most every 30 seconds. It never rejects: a failed read keeps the last
 * answer, which is off until the first one.
 */
export const remoteFlag = (
  client: Client,
  key: string,
  onError: (message: string | undefined) => void,
): (() => Promise<boolean>) => {
  let last = false;
  let current = Promise.resolve(last);
  let staleAt = 0;
  const refresh = async () => {
    const answer = await client.getBooleanDetails(key, false);
    if (answer.reason === StandardResolutionReasons.ERROR || answer.errorCode) {
      onError(answer.errorMessage);
    } else {
      last = answer.value;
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
