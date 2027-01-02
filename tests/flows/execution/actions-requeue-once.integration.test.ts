// First: it stubs the jobs the controller imports.
import { neighbour, passes, soon, useBlockedJobs } from './requeue-blocked.fixture.ts';
import { sql } from 'drizzle-orm';
import { describe, expect, test, vi } from 'vitest';
import { withDatabaseSession } from '../../../apps/api/src/database/connection.ts';
import { requeueAttempt } from '../../../apps/api/src/evals/executions/controller/requeue.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, org, trial } from './actions.fixture.ts';

describe.skipIf(!dbUrl)('a requeue that waits or is repeated', () => {
  const {
    suite,
    kinds,
    claimedAttempt,
    stuckAttempt,
    whileRunning,
    holders,
    starts,
    startedExecutions,
    keepJobsRunning,
    logged,
    slowRetry,
    config,
    provider,
    clearProvider,
  } = useBlockedJobs();

  test.each(kinds)(
    'a $kind whose requeue was saved without an answer starts once',
    async ({ number, seed }) => {
      await seed(number);
      await provider('reachable');
      keepJobsRunning();
      let lost = false;
      const database = suite.controllerDb;
      const transaction = database.transaction.bind(database);
      const spy = vi.spyOn(database, 'transaction').mockImplementation(async (run, options) => {
        const result = await transaction(run, options);
        if (!lost && !(await holders(number)).length) {
          lost = true;
          throw new Error('The connection was lost after COMMIT.');
        }
        return result;
      });
      try {
        await whileRunning(async (loop) => {
          await vi.waitFor(() => {
            expect(lost).toBe(true);
          }, soon);
          await passes();
          expect(starts()).toStrictEqual([]);
          slowRetry(loop);
          await vi.waitFor(() => {
            expect(loop.waitingJobs.size).toBe(0);
            expect(starts()).toHaveLength(1);
          }, soon);
          loop.retryAfter.clear();
          await passes();
          expect(starts()).toHaveLength(1);
          expect(await holders(number)).toStrictEqual([controller]);
        });
      } finally {
        spy.mockRestore();
      }
    },
  );

  test.each(kinds)(
    'a $kind is not reset when its controller returns during the provider call',
    async ({ number, seed }) => {
      await seed(number, { holder: neighbour });
      await provider('reachable');
      await provider('hold');
      keepJobsRunning();
      await whileRunning(async () => {
        await vi.waitFor(async () => {
          expect(await logged('calls.log')).toBe(1);
        }, soon);
        await withDatabaseSession(suite.controllerDb, async (session) => {
          await session.execute(
            sql`SELECT pg_advisory_lock(hashtextextended(${'malm-controller:' + neighbour},0))`,
          );
          await clearProvider('hold');
          await passes();
          expect(await holders(number)).toStrictEqual([neighbour]);
          expect(starts()).toStrictEqual([]);
          await session.execute(sql`SELECT pg_advisory_unlock_all()`);
        });
      });
    },
  );

  test('a trial another controller requeued is not reset by a retry of this one', async () => {
    await stuckAttempt(480, { holder: neighbour });
    keepJobsRunning();
    await whileRunning(async (loop) => {
      await vi.waitFor(async () => {
        expect(await logged('answers.log')).toBe(1);
      }, soon);
      await requeueAttempt(
        {
          ...config(),
          CONTROLLER_ID: neighbour,
          CONTROLLER_STATE_DIRECTORY: config().CONTROLLER_STATE_DIRECTORY + '/b',
        },
        suite.controllerDb,
        { org_id: org, execution_id: id(480), trial_id: trial.trial_id, attempt: 1 },
      );
      await vi.waitFor(() => {
        expect(starts()).toHaveLength(1);
      }, soon);
      await provider('reachable');
      loop.retryAfter.clear();
      await passes();
      expect(starts()).toHaveLength(1);
      expect(await holders(480)).toStrictEqual([controller]);
    });
  });

  test('a stuck trial holds back no job of a stopped controller, even in its organization', async () => {
    await stuckAttempt(490);
    await claimedAttempt(491, { holder: neighbour });
    await claimedAttempt(492, { holder: neighbour });
    keepJobsRunning();
    await whileRunning(async () => {
      await vi.waitFor(() => {
        expect(starts()).toHaveLength(2);
      }, soon);
    });
  });

  test('a trial cut off before its launch reruns after it waited behind stuck ones', async () => {
    await stuckAttempt(580);
    await stuckAttempt(581);
    await claimedAttempt(582);
    await provider('slow', '2000');
    keepJobsRunning();
    await whileRunning(async () => {
      await vi.waitFor(
        () => {
          expect(startedExecutions()).toStrictEqual([id(582)]);
        },
        { timeout: 15_000, interval: 50 },
      );
    });
  });
});
