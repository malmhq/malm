import { setTimeout as delay } from 'node:timers/promises';
import { ZodError } from 'zod';
import { ApiError } from '@malm/contracts';

/** As long as the controller's health check lets it run without a finished pass. */
const unansweredLimitMs = 60_000;

/**
 * Asks at an interval whether a running job may go on, and stops it when it may not: it was
 * cancelled, its organization is gone or another controller took it. A database that does not
 * answer has not said so; the job goes on until a minute passes without an answer.
 *
 * This is not what keeps two controllers apart. A job is its controller's while that controller
 * holds its session advisory lock, and losing the lock's connection ends the whole controller.
 */
export const watchJob = async ({
  intervalMs,
  signal,
  mayGoOn,
  stop,
}: {
  intervalMs: number;
  signal: AbortSignal;
  mayGoOn: () => Promise<boolean>;
  stop: () => void;
}) => {
  let answeredAt = Date.now();
  while (!signal.aborted) {
    try {
      await delay(intervalMs, undefined, { signal });
    } catch {
      return; // the job ended
    }
    try {
      if (!(await mayGoOn())) {
        stop();
      }
      answeredAt = Date.now();
    } catch (error) {
      // A refusal or a row that is no longer there is an answer.
      const answered = error instanceof ApiError || error instanceof ZodError;
      if (answered || Date.now() - answeredAt >= unansweredLimitMs) {
        stop();
        return;
      }
    }
  }
};
