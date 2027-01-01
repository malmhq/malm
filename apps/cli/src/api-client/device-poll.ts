import { setTimeout as sleep } from 'node:timers/promises';
import { withoutVerdict } from '@malm/http-client';

/** `slow_down` widens the poll interval by five seconds, as RFC 8628 requires. */
export const SLOW_DOWN_MILLISECONDS = 5000;

/**
 * Polls until the API answers about the code. A throttled, failing or unreachable API has not, so
 * it is asked again, more slowly, while the code lasts (RFC 8628 section 3.5); the last failure
 * stands when no time is left for another poll.
 */
export const pollForVerdict = async <T extends { status: number; retryAfterMs: number }>(
  poll: () => Promise<T>,
  {
    interval,
    deadline,
    signal,
  }: { interval: number; deadline: number; signal: AbortSignal | undefined },
) => {
  let slower = interval;
  for (;;) {
    const polled = await poll().catch((error: unknown) => ({ failure: error, retryAfterMs: 0 }));
    if ('status' in polled && !withoutVerdict(polled.status)) {
      return polled;
    }
    slower += SLOW_DOWN_MILLISECONDS;
    const wait = Math.max(slower, polled.retryAfterMs);
    if (Date.now() + wait >= deadline) {
      if ('failure' in polled) {
        throw polled.failure;
      }
      return polled;
    }
    await sleep(wait, undefined, { ...(signal && { signal }) });
  }
};
