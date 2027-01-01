import type * as Files from 'node:fs/promises';
import { chmod, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, test, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { withDatabaseSession } from '../../../apps/api/src/database/connection.ts';
import { holdTrialFinalization } from '../../../apps/api/src/evals/executions/controller/ownership-release.ts';
import { claimTrialAttempt } from '../../../apps/api/src/evals/executions/controller/ownership.ts';
import { requeueAttempt } from '../../../apps/api/src/evals/executions/controller/requeue.ts';
import { requeueOwnAttempts } from '../../../apps/api/src/evals/executions/controller/requeue-pass.ts';
import { ControllerOperationError } from '../../../apps/api/src/evals/executions/controller/diagnostics.ts';
import { recordControllerLaunchFailure } from '../../../apps/api/src/evals/executions/controller/launch-failure.ts';
import { recoverControllerAttempt } from '../../../apps/api/src/evals/executions/controller/recovery.ts';
import { controllerAttemptDirectory } from '../../../apps/api/src/evals/executions/controller/runtime.ts';
import { prepareProviderLaunch } from '../../../apps/api/src/evals/executions/controller/runtime/provider.ts';
import { providerControl } from '../../../apps/api/src/evals/executions/controller/sandbox/provider-control.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, org, trial, useActionsSuite } from './actions.fixture.ts';
import { controllerLoop } from './controller-loop.fixture.ts';

/** Controller facts must be root-owned, which a test user cannot create; only the uid is stubbed. */
vi.mock('node:fs/promises', async (importOriginal) => {
  const files = await importOriginal<typeof Files>();
  return {
    ...files,
    open: async (...args: Parameters<typeof Files.open>) => {
      const handle = await files.open(...args);
      const inspect = handle.stat.bind(handle);
      return Object.assign(handle, {
        stat: async () => Object.assign(await inspect(), { uid: 0 }),
      });
    },
  };
});

describe.skipIf(!dbUrl)('stale job requeue through PostgreSQL', () => {
  const suite = useActionsSuite();
  const { insertExecution } = suite;
  test('a job whose controller holds no database lock is stale, and requeueing resets it from the start', async () => {
    const execution = id(40),
      request = id(140);
    await insertExecution({ execution, request, status: 'queued', queuedAttempt: true });
    const claim = {
      org_id: org,
      execution_id: execution,
      trial_id: trial.trial_id,
      attempt: 1,
      request_id: request,
      controller_id: controller,
    };
    const claimed = await claimTrialAttempt(suite.controllerDb, claim);
    expect.assert(claimed);
    // Taken: other controllers skip it while its controller holds the advisory lock.
    await withDatabaseSession(suite.admin, async (session) => {
      await session.execute(
        sql`SELECT pg_advisory_lock(hashtextextended(${'malm-controller:' + controller},0))`,
      );
      const live = await suite.controllerDb.execute(
        sql`SELECT execution_id FROM malm.pending_controller_stale_attempts(10) WHERE execution_id=${execution}::uuid`,
      );
      expect(live.rows).toStrictEqual([]);
      // A pooled connection would keep the lock, so end the session as a dying controller does.
      throw new Error('session ended');
    }).catch((error: unknown) => {
      expect(error).toMatchObject({ message: 'session ended' });
    });
    // The lock is gone with its session: the mark is stale and frees the job.
    const stale = await suite.controllerDb.execute(
      sql`SELECT execution_id,trial_id,attempt FROM malm.pending_controller_stale_attempts(10) WHERE execution_id=${execution}::uuid`,
    );
    expect(stale.rows).toStrictEqual([
      { execution_id: execution, trial_id: trial.trial_id, attempt: 1 },
    ]);
    await requeueAttempt(
      controllerConfig({ CONTROLLER_STATE_DIRECTORY: tmpdir() }),
      suite.controllerDb,
      claimed,
    );
    const row = await suite.admin.execute(
      sql`SELECT status,controller_id,may_have_started,retention_state
        FROM malm.attempts WHERE execution_id=${execution}::uuid`,
    );
    expect(row.rows).toStrictEqual([
      {
        status: 'queued',
        controller_id: null,
        may_have_started: false,
        retention_state: 'none',
      },
    ]);
    // It is offered again and the next claim takes it for a new controller.
    expect(await claimTrialAttempt(suite.controllerDb, claim)).toStrictEqual(claimed);
  });

  test('requeueing a trial of a cancelled run ends it and returns its upload reservation', async () => {
    const execution = id(46),
      request = id(146);
    await insertExecution({ execution, request, status: 'queued', queuedAttempt: true });
    const claimed = await claimTrialAttempt(suite.controllerDb, {
      org_id: org,
      execution_id: execution,
      trial_id: trial.trial_id,
      attempt: 1,
      request_id: request,
      controller_id: controller,
    });
    expect.assert(claimed);
    await suite.admin.execute(sql`UPDATE malm.attempts SET
      capture='{"reserved_bytes":70,"reserved_operations":3}'::jsonb
      WHERE execution_id=${execution}::uuid`);
    await suite.admin.execute(sql`UPDATE malm.execution_states SET reserved_bytes=100,
      reserved_operations=5 WHERE execution_id=${execution}::uuid`);
    await suite.admin.execute(sql`UPDATE malm.executions SET cancel_requested_at=now(),
      cancel_requested_by_kind='api-key',cancel_requested_by_id='key_test'
      WHERE id=${execution}::uuid`);
    await requeueAttempt(
      controllerConfig({ CONTROLLER_STATE_DIRECTORY: tmpdir() }),
      suite.controllerDb,
      claimed,
    );
    const row = await suite.admin.execute(sql`SELECT a.status,a.controller_id,
      a.released_at IS NOT NULL AS released,s.reserved_bytes::int,s.reserved_operations
      FROM malm.attempts a JOIN malm.execution_states s ON s.execution_id=a.execution_id
      WHERE a.execution_id=${execution}::uuid`);
    expect(row.rows).toStrictEqual([
      {
        status: 'cancelled',
        controller_id: null,
        released: true,
        reserved_bytes: 30,
        reserved_operations: 2,
      },
    ]);
  });

  // Root may delete inside a read-only folder, so only another user shows the failure.
  test.skipIf(process.getuid?.() === 0)(
    'a restart during evidence saving deletes the sealed capture and runs the trial again',
    async () => {
      const execution = id(43),
        request = id(143);
      await insertExecution({ execution, request, status: 'queued', queuedAttempt: true });
      const claim = {
        org_id: org,
        execution_id: execution,
        trial_id: trial.trial_id,
        attempt: 1,
        request_id: request,
        controller_id: controller,
      };
      expect(await claimTrialAttempt(suite.controllerDb, claim)).toStrictEqual(claim);
      await holdTrialFinalization(suite.controllerDb, claim, { uncertain: false });
      const directory = await mkdtemp(join(await realpath(tmpdir()), 'malm-sealed-'));
      const config = controllerConfig({
        CONTROLLER_ID: controller,
        CONTROLLER_STATE_DIRECTORY: directory,
      });
      const root = controllerAttemptDirectory(config, claim);
      const sealed = join(root, 'capture', 'sealed');
      const folders = [join(sealed, 'files'), sealed];
      await mkdir(join(sealed, 'files'), { recursive: true });
      await writeFile(join(sealed, 'files', 'trace.json'), '{}', { mode: 0o400 });
      for (const folder of folders) {
        await chmod(folder, 0o500);
      }
      try {
        await requeueOwnAttempts(
          controllerLoop({ config, pool: suite.controllerDb, store: suite.store }),
        );
        await expect(readdir(root)).rejects.toMatchObject({ code: 'ENOENT' });
        const run = await suite.admin.execute(
          sql`SELECT status FROM malm.executions WHERE id=${execution}::uuid`,
        );
        expect(run.rows).toStrictEqual([{ status: 'queued' }]);
        expect(await claimTrialAttempt(suite.controllerDb, claim)).toStrictEqual(claim);
      } finally {
        for (const folder of folders.toReversed()) {
          await chmod(folder, 0o700).catch(() => {});
        }
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

  test.each([
    { status: 'completed', capture: null, number: 44 },
    { status: 'unknown', capture: '{"state":"applied"}', number: 45 },
  ])(
    'a restart keeps the folder of a $status attempt that waits for its release',
    async ({ status, capture, number }) => {
      const execution = id(number),
        request = id(number + 100);
      await insertExecution({ execution, request, status: 'queued', queuedAttempt: true });
      const claim = {
        org_id: org,
        execution_id: execution,
        trial_id: trial.trial_id,
        attempt: 1,
        request_id: request,
        controller_id: controller,
      };
      expect(await claimTrialAttempt(suite.controllerDb, claim)).toStrictEqual(claim);
      await suite.admin.execute(sql`UPDATE malm.attempts SET status=${status},
        capture=${capture}::jsonb WHERE execution_id=${execution}::uuid`);
      const directory = await mkdtemp(join(await realpath(tmpdir()), 'malm-applied-'));
      const config = controllerConfig({
        CONTROLLER_ID: controller,
        CONTROLLER_STATE_DIRECTORY: directory,
      });
      const root = controllerAttemptDirectory(config, claim);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'launch-intent.json'), '{}');
      try {
        await requeueAttempt(config, suite.controllerDb, claim);
        expect(await readdir(root)).toStrictEqual(['launch-intent.json']);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

  test.each([
    { code: 'TRIAL_PLAN_SECRET_MISSING', starts: 1, number: 41 },
    { code: 'SANDBOX_START_TIMEOUT', starts: 3, number: 42 },
  ])('a trial failing with $code ends after $starts start(s)', async ({ code, starts, number }) => {
    const execution = id(number),
      request = id(number + 100);
    await insertExecution({
      execution,
      request,
      status: 'queued',
      queuedAttempt: true,
      preparation: true,
    });
    const directory = await mkdtemp(join(await realpath(tmpdir()), 'malm-start-'));
    const loop = {
      config: controllerConfig({ CONTROLLER_STATE_DIRECTORY: directory }),
      pool: suite.controllerDb,
      startFailures: new Map<string, number>(),
    };
    const find = vi.spyOn(providerControl, 'find').mockResolvedValue(null);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const outcomes: string[] = [];
    let left: string[] = [];
    try {
      for (let start = 0; start < starts; start += 1) {
        const scope = await claimTrialAttempt(suite.controllerDb, {
          org_id: org,
          execution_id: execution,
          trial_id: trial.trial_id,
          attempt: 1,
          request_id: request,
          controller_id: controller,
        });
        expect.assert(scope);
        const root = controllerAttemptDirectory(loop.config, scope);
        await mkdir(join(root, 'plan-login'), { recursive: true });
        await writeFile(join(root, 'plan-login', 'claude-token'), 'login');
        await writeFile(join(root, `delivered-model-key-${'a'.repeat(64)}.json`), '{}');
        await prepareProviderLaunch({
          config: loop.config,
          pool: suite.controllerDb,
          scope,
          root,
          signal: new AbortController().signal,
          provider: 'docker',
          keyFile: undefined,
        });
        await recordControllerLaunchFailure(loop.config, [scope], {
          error: new ControllerOperationError(code, 'The trial could not start.'),
        });
        outcomes.push(await recoverControllerAttempt(loop, scope));
        left = await readdir(root).catch(() => []);
      }
    } finally {
      find.mockRestore();
      log.mockRestore();
      await rm(directory, { recursive: true, force: true });
    }
    expect(outcomes).toStrictEqual([
      ...Array.from({ length: starts - 1 }, () => 'requeued'),
      'released-unstarted',
    ]);
    // The ended attempt keeps its facts but no credential: no capture follows a failed start.
    expect(left).toContain('no-start.json');
    expect(left.filter((name) => /^(?:plan-login|delivered-model-key-)/u.test(name))).toStrictEqual(
      [],
    );
    const shown = await suite.get(`/v1/orgs/${org}/executions/${execution}`);
    expect(shown.json()).toMatchObject({
      status: 'failed',
      status_detail: { trial_failures: [{ trial_id: trial.trial_id, attempt: 1, code }] },
    });
  });
});
