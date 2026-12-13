import { setTimeout as delay } from 'node:timers/promises';
import { ApiError } from '@malm/contracts';
import { withControllerAttempt } from '../ownership.ts';
import { stopMember } from './session.ts';
import type { RuntimeSession } from './session.ts';

const cancelWatchTickMs = 5_000;

/** Poll until the attempt may no longer run (cancelled, stopped, suspended or taken over), then stop its sandbox. */
export const watchRuntimeCancellation = async (session: RuntimeSession) => {
  const signal = session.cancellation.signal;
  for (;;) {
    try {
      await delay(cancelWatchTickMs, undefined, { signal });
    } catch {
      return; // the runtime ended
    }
    for (const member of session.members.values()) {
      const live = await withControllerAttempt(session.pool, member.scope, (_client, _row, ok) =>
        Promise.resolve(ok),
      ).catch((error: unknown) => !(error instanceof ApiError)); // a database blip keeps the trial running
      if (!live) {
        stopMember(session, member);
        return;
      }
    }
  }
};
