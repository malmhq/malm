// First: it stubs the jobs the controller imports.
import {
  exists,
  manyOrganizations,
  neighbour,
  passes,
  soon,
  useBlockedJobs,
} from './requeue-blocked.fixture.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { describe, expect, test, vi } from 'vitest';
import { launchParentAction } from '../../../apps/api/src/evals/executions/controller/parent-jobs.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, evaluation, id, org, other } from './actions.fixture.ts';

describe.skipIf(!dbUrl)('a job whose sandbox cannot be stopped', () => {
  const {
    suite,
    kinds,
    stuckAttempt,
    stuckAction,
    queueOther,
    whileRunning,
    starts,
    startedOrganizations,
    logged,
    provider,
    clearProvider,
  } = useBlockedJobs();

  test.each(kinds)(
    'a stuck $kind holds back no other organization, and runs again once its sandbox is stopped',
    async ({ number, seed }) => {
      const root = await seed(number);
      await queueOther(number + 1);
      const errors = await whileRunning(async (loop) => {
        await vi.waitFor(() => {
          expect(startedOrganizations()).toContain(other);
        }, soon);
        // Unconfirmed: the job keeps its record and is not offered again beside its old run.
        expect(await exists(root)).toBe(true);
        expect(starts()).toStrictEqual([]);
        // A retry that fails again must not stop the controller.
        const calls = await logged('calls.log');
        loop.retryAfter.clear();
        await vi.waitFor(async () => {
          expect(await logged('calls.log')).toBeGreaterThan(calls);
        }, soon);
        await provider('reachable');
        await vi.waitFor(async () => {
          loop.retryAfter.clear();
          expect(await exists(root)).toBe(false);
          expect(starts()).toContain(org);
        }, soon);
      });
      expect(errors).toContainEqual(
        expect.objectContaining({ code: 'SANDBOX_PROVIDER_UNREACHABLE' }),
      );
    },
  );

  test('an upgrade does not end a run while its old sandbox may still run', async () => {
    const { root } = await stuckAction(470, 'preparation', { artifact: 'c'.repeat(64) });
    await queueOther(471);
    const ended = async () =>
      (await suite.admin.execute(sql`SELECT status FROM malm.executions WHERE id=${id(470)}::uuid`))
        .rows[0]?.['status'];
    await whileRunning(async (loop) => {
      await vi.waitFor(() => {
        expect(startedOrganizations()).toContain(other);
      }, soon);
      // Also once the run's own turn has come.
      loop.retryAfter.clear();
      await passes();
      loop.retryAfter.clear();
      await passes();
      expect(await ended()).toBe('preparing');
      await provider('reachable');
      loop.retryAfter.clear();
      await vi.waitFor(async () => {
        expect(await exists(root)).toBe(false);
      }, soon);
    });
  });

  test('a review that fails on a live controller is requeued later, without a restart', async () => {
    const { action, root } = await stuckAction(450, 'saved');
    await whileRunning(
      async (loop) => {
        launchParentAction(loop, action);
        await Promise.all(loop.parentJobs.values());
        expect(await exists(root)).toBe(true);
        await provider('reachable');
        loop.retryAfter.clear();
        await vi.waitFor(async () => {
          expect(await exists(root)).toBe(false);
        }, soon);
      },
      { ownAttemptsRequeued: true },
    );
  });

  test('many stuck trials of one organization cost a pass one failed provider call', async () => {
    for (const number of [460, 461, 462, 463, 464]) {
      await stuckAttempt(number);
    }
    await queueOther(465);
    await whileRunning(async () => {
      await vi.waitFor(() => {
        expect(startedOrganizations()).toContain(other);
      }, soon);
    });
    expect(await logged('calls.log')).toBeLessThan(4);
  });

  test('an upgrade with slow stuck trials delays the others by one provider call', async () => {
    const runs = [500, 501, 502, 503];
    for (const number of runs) {
      await stuckAttempt(number);
      const action = {
        protocol: 'controller_execution_action_v1',
        scope: {
          org_id: org,
          evaluation_id: evaluation,
          execution_id: id(number),
          request_id: id(number + 100),
          controller_id: controller,
          action_revision: 1,
        },
        phase: 'trials',
        state: 'claimed',
        artifact_sha256: 'c'.repeat(64),
        resources: {
          concurrency: 1,
          cpu_millis: 500,
          memory_mib: 768,
          disk_mib: 128,
          pids: 192,
          timeout_seconds: 0,
        },
      };
      await suite.admin
        .execute(sql`UPDATE malm.execution_states SET action=${JSON.stringify(action)}::jsonb
        WHERE execution_id=${id(number)}::uuid`);
    }
    // Its evidence is saved, so the trial is not requeued: ending the run releases it.
    await suite.admin.execute(sql`UPDATE malm.attempts SET
      capture='{"state":"applied","reserved_bytes":5,"reserved_operations":1}'::jsonb
      WHERE execution_id=${id(503)}::uuid`);
    await suite.admin
      .execute(sql`UPDATE malm.execution_states SET reserved_bytes=5,reserved_operations=1
      WHERE execution_id=${id(503)}::uuid`);
    await provider('slow', '2000');
    await queueOther(510);
    await whileRunning(async (loop) => {
      await vi.waitFor(
        () => {
          expect(startedOrganizations()).toContain(other);
        },
        { timeout: 20_000, interval: 50 },
      );
      expect(await logged('answers.log')).toBeLessThan(3);
      await clearProvider('slow');
      await provider('reachable');
      await vi.waitFor(
        async () => {
          loop.retryAfter.clear();
          const { rows } = await suite.admin.execute(sql`SELECT e.status,
            s.action->>'failure' AS failure,s.reserved_bytes::int AS reserved,a.status AS trial
            FROM malm.executions e JOIN malm.execution_states s ON s.execution_id=e.id
            JOIN malm.attempts a ON a.execution_id=e.id WHERE e.org_id=${org}::uuid`);
          expect(rows).toStrictEqual(
            runs.map(() => ({
              status: 'failed',
              failure: 'release_replaced',
              reserved: 0,
              trial: 'failed',
            })),
          );
        },
        { timeout: 20_000, interval: 200 },
      );
      expect(starts()).toStrictEqual([]);
    });
  });

  test('slow stuck trials of five organizations delay the others by one provider call', async () => {
    for (const [index, owner] of manyOrganizations.entries()) {
      await stuckAttempt(520 + index, owner);
    }
    await provider('slow', '2000');
    await queueOther(530);
    await whileRunning(async () => {
      await vi.waitFor(
        () => {
          expect(startedOrganizations()).toContain(other);
        },
        { timeout: 20_000, interval: 50 },
      );
      expect(await logged('answers.log')).toBeLessThan(3);
    });
  });

  test.each([
    { jobs: 'its own jobs', number: 540, holder: controller, failFirst: false },
    { jobs: 'waiting jobs', number: 550, holder: controller, failFirst: true },
    { jobs: 'jobs of a stopped controller', number: 560, holder: neighbour, failFirst: false },
  ])(
    'a stop ends the requeue of $jobs after the current one',
    async ({ number, holder, failFirst }) => {
      for (const offset of [0, 1, 2]) {
        await stuckAttempt(number + offset, { holder });
      }
      const ready = async () => {
        await provider('reachable');
        await provider('slow', '500');
      };
      const before = failFirst ? 3 : 0;
      if (!failFirst) {
        await ready();
      }
      await whileRunning(async (loop) => {
        if (failFirst) {
          await vi.waitFor(async () => {
            expect(await logged('answers.log')).toBe(before);
          }, soon);
          await delay(500);
          await ready();
          loop.retryAfter.clear();
        }
        await vi.waitFor(async () => {
          expect(await logged('calls.log')).toBe(before + 1);
        }, soon);
      });
      expect(await logged('calls.log')).toBe(before + 1);
    },
  );

  test('a stuck trial that never started ends after the 30-minute limit', async () => {
    const root = await stuckAttempt(570);
    await whileRunning(
      async () => {
        await vi.waitFor(async () => {
          const { rows } = await suite.admin.execute(sql`SELECT status,
            failure->'cause'->>'code' AS code FROM malm.attempts WHERE execution_id=${id(570)}::uuid`);
          expect(rows).toStrictEqual([{ status: 'failed', code: 'TRIAL_RECOVERY_FAILED' }]);
        }, soon);
      },
      { captureFailures: new Map([[root, { count: 5, since: Date.now() - 31 * 60_000 }]]) },
    );
  });
});
