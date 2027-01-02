import type * as Timers from 'node:timers/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { controllerPreparationResources, hostedEvalConfigSchema } from '@malm/eval-contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  openDatabase,
  withDatabaseSession,
  type Database,
} from '../../../apps/api/src/database/connection.ts';
import { claimAnalysis, pendingAnalyses } from '../../../apps/api/src/evals/analysis/controller.ts';
import { runControllerAnalysis } from '../../../apps/api/src/evals/analysis/controller/main.ts';
import { claimControllerPreparation } from '../../../apps/api/src/evals/executions/controller/actions/preparation.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { coordinateController } from '../../../apps/api/src/evals/executions/controller/loop.ts';
import { claimNewParentAction } from '../../../apps/api/src/evals/executions/controller/parent-claims.ts';
import { runControllerPreparation } from '../../../apps/api/src/evals/executions/controller/preparation/main.ts';
import { requeueStaleJobs } from '../../../apps/api/src/evals/executions/controller/requeue-pass.ts';
import { runControllerSaved } from '../../../apps/api/src/evals/executions/controller/saved/main.ts';
import { enrollOrganization } from '../../support/organizations.fixture.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { analysisFixture } from '../analysis/analysis.fixture.ts';
import {
  config as evalConfig,
  controller,
  evaluation,
  id,
  manifest,
  org,
  useActionsSuite,
} from './actions.fixture.ts';
import { controllerLoop } from './controller-loop.fixture.ts';

/** The jobs' own waits, ended by `nextCheck`, and a work step that runs until the test ends it. */
const held = vi.hoisted(() => {
  const state: {
    wake?: (() => void) | undefined;
    signal?: AbortSignal | undefined;
    finish: () => void;
  } = { finish: () => undefined };
  const work = (signal: AbortSignal) =>
    new Promise<never>((_resolve, reject) => {
      state.signal = signal;
      state.finish = () => {
        reject(new Error('work finished'));
      };
      signal.addEventListener('abort', () => {
        reject(new Error('work aborted'));
      });
    });
  return { state, work };
});

vi.mock('node:timers/promises', async (original) => {
  const timers = await original<typeof Timers>();
  return {
    ...timers,
    setTimeout: (ms: number, value: unknown, options?: { signal?: AbortSignal }) =>
      ms < 10_000
        ? timers.setTimeout(ms, value, options)
        : new Promise((resolve, reject) => {
            const stop = () => {
              held.state.wake = undefined;
              reject(new Error('wait aborted'));
            };
            if (options?.signal?.aborted) {
              stop();
              return;
            }
            options?.signal?.addEventListener('abort', stop);
            held.state.wake = () => {
              held.state.wake = undefined;
              resolve(value);
            };
          }),
  };
});
// The work itself needs a sealed release, root-owned folders and a child process. The claim, the
// checks around the work and the takeover are real.
const sealed = { files: new Proxy({}, { get: () => ({}) }) };
vi.mock('../../../apps/api/src/evals/executions/controller/release.ts', async (original) => ({
  ...(await original<object>()),
  pinnedControllerRuntime: (runtime: unknown) => Promise.resolve({ runtime, manifest: sealed }),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/context.ts', async (original) => ({
  ...(await original<object>()),
  assertPrivateDirectory: vi.fn(),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/trial.ts', () => ({
  runSavedTrial: (run: { workSignal: AbortSignal }) => held.work(run.workSignal),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/preparation/inputs.ts', () => ({
  stageControllerInputs: (_store: unknown, _scope: unknown, input: { signal: AbortSignal }) =>
    held.work(input.signal),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/preparation/local.ts', () => ({
  launchLocalPreparation: vi.fn(),
  finishLocalPreparation: (_context: unknown, error: Error) => Promise.reject(error),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/credentials.ts', async (original) => ({
  ...(await original<object>()),
  controllerTargetCredentials: () => Promise.resolve({ policy: [], environment: {} }),
}));
vi.mock('../../../apps/api/src/evals/analysis/controller/runtime.ts', async (original) => ({
  ...(await original<object>()),
  resolveAnalysisRuntime: ({ config }: { config: unknown }) => Promise.resolve(config),
  analysisStateRoot: () => Promise.resolve('/unused'),
}));
vi.mock('../../../apps/api/src/evals/analysis/controller/prepare.ts', () => ({
  prepareAnalysis: (job: { workSignal: AbortSignal }) => held.work(job.workSignal),
}));

const next = id(5);
const rethrow = (error: unknown) => {
  throw error;
};

describe.skipIf(!dbUrl)('a running job checks that it may go on', () => {
  const suite = useActionsSuite();
  let directory = '';
  let pool: Database;
  const sessions = new Set<() => void>();

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'malm-job-check-'));
    const url = new URL(suite.policyUrl);
    url.username = 'malm_controller';
    pool = openDatabase(url.href);
  });
  // A test claims only the work it seeded.
  beforeEach(async () => {
    await suite.admin.execute(sql`DELETE FROM malm.trial_actions`);
    await suite.admin.execute(sql`DELETE FROM malm.analyses`);
  });
  afterEach(() => {
    for (const end of sessions) {
      end();
    }
    held.state.finish();
  });
  afterAll(async () => {
    await pool.$client.end();
    await rm(directory, { recursive: true, force: true });
  });

  const hostOf = (controllerId: string) => ({
    config: controllerConfig({
      CONTROLLER_ID: controllerId,
      CONTROLLER_STATE_DIRECTORY: directory,
    }),
    pool,
    store: suite.store,
  });
  const signal = () => new AbortController().signal;

  /** Runs statements in a session of its own; the result ends that session. */
  const openSession = async (...statements: string[]) => {
    const session = await suite.admin.$client.connect();
    const end = () => {
      if (sessions.delete(end)) {
        session.release(true);
      }
    };
    sessions.add(end);
    for (const statement of statements) {
      await session.query(statement);
    }
    return end;
  };
  /** The lock a controller holds for its whole life. */
  const lockController = () =>
    openSession(`SELECT pg_advisory_lock(hashtextextended('malm-controller:${controller}',0))`);
  /** Ends the job's wait and returns once its check is over. */
  const nextCheck = async () => {
    const settled = () =>
      vi.waitFor(
        () => {
          expect(held.state.wake !== undefined || held.state.signal?.aborted).toBe(true);
        },
        { timeout: 5_000 },
      );
    await settled();
    held.state.wake?.();
    await settled();
  };

  /** The next check waits for a table lock, and the database ends it with an error. */
  const missedCheck = async () => {
    const unlock = await openSession(
      'BEGIN',
      'LOCK TABLE malm.organizations IN ACCESS EXCLUSIVE MODE',
    );
    const checked = nextCheck();
    await vi.waitFor(async () => {
      const { rows } = await suite.admin.execute(sql`SELECT pg_cancel_backend(pid) AS ended
        FROM pg_stat_activity WHERE datname=current_database() AND usename='malm_controller'
          AND wait_event_type='Lock'`);
      expect(rows).toStrictEqual([{ ended: true }]);
    });
    await checked;
    unlock();
  };

  const claimReview = async (controllerId: string) => {
    const action = await claimNewParentAction(controllerLoop(hostOf(controllerId)));
    expect.assert(action?.automatic_trial_id);
    return action;
  };
  const review = {
    seed: async (execution: string, request: string) => {
      await suite.insertExecution({ execution, request, status: 'queued', queuedAttempt: true });
      const checkpoint = JSON.stringify({
        key: 'captures/a.json',
        sha256: 'e'.repeat(64),
        bytes: 1,
      });
      const where = sql`WHERE execution_id=${execution}::uuid`;
      await suite.admin.execute(sql`UPDATE malm.executions SET config=jsonb_set(config,
        '{scenarios,0,expectations}','[{"id":"items","text":"It lists the items."}]'::jsonb)
        WHERE id=${execution}::uuid`);
      await suite.admin.execute(sql`UPDATE malm.attempts SET status='completed',
        controller_id=${controller}::uuid,retention_state='released',released_at=now(),
        checkpoint=${checkpoint}::jsonb ${where}`);
      await suite.admin.execute(sql`INSERT INTO malm.trial_actions
        (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint)
        SELECT execution_id,request_id,trial_id,${org}::uuid,1,'review','queued',uuidv7(),
          ${checkpoint}::jsonb FROM malm.attempts ${where}`);
    },
    start: async () =>
      runControllerSaved(hostOf(controller), await claimReview(controller), { signal: signal() }),
    takeOver: () => claimReview(next),
    owner: (execution: string) =>
      sql`SELECT automatic_action->'scope'->>'controller_id' AS owner FROM malm.trial_actions
        WHERE execution_id=${execution}::uuid`,
  };

  const claimPreparation = async (execution: string, request: string, controllerId: string) => {
    const action = await claimControllerPreparation(
      pool,
      {
        org_id: org,
        evaluation_id: evaluation,
        execution_id: execution,
        request_id: request,
        controller_id: controllerId,
        action_revision: 1,
      },
      { artifact: 'a'.repeat(64), resources: controllerPreparationResources },
    );
    expect.assert(action);
    return action;
  };
  const preparation = {
    seed: (execution: string, request: string) =>
      suite.insertExecution({ execution, request, status: 'queued', selectionManifest: false }),
    start: async (execution: string, request: string) =>
      runControllerPreparation({
        ...hostOf(controller),
        action: await claimPreparation(execution, request, controller),
        signal: signal(),
      }),
    takeOver: (execution: string, request: string) => claimPreparation(execution, request, next),
    owner: (execution: string) =>
      sql`SELECT action->'scope'->>'controller_id' AS owner FROM malm.execution_states
        WHERE execution_id=${execution}::uuid`,
  };

  const claimNextAnalysis = async (controllerId: string) => {
    const [pending] = await pendingAnalyses(pool);
    expect.assert(pending);
    const row = await claimAnalysis(pool, pending, { controllerId, artifact: 'a'.repeat(64) });
    expect.assert(row);
    return row;
  };
  const analysis = {
    seed: async (execution: string, request: string) => {
      const { readySource } = await analysisFixture(join(directory, execution));
      const { scope } = readySource;
      // The fixture's source names its own ids; give it this execution's.
      const source = JSON.stringify(readySource)
        .replaceAll(scope.execution_id, execution)
        .replaceAll(scope.request_id, request);
      await enrollOrganization(suite.admin, scope.org_id);
      await suite.admin.execute(sql`INSERT INTO malm.evaluations
        (id,org_id,config,inputs,created_by_kind,created_by_id)
        VALUES (${scope.evaluation_id}::uuid,${scope.org_id}::uuid,
          ${JSON.stringify(hostedEvalConfigSchema.parse({ ...evalConfig, evaluation_id: scope.evaluation_id }))}::jsonb,
          ${JSON.stringify(manifest)}::jsonb,'api-key','key_test')`);
      await suite.insertExecution({
        execution,
        request,
        status: 'completed',
        orgId: scope.org_id,
        evaluationId: scope.evaluation_id,
      });
      await suite.admin.execute(sql`INSERT INTO malm.analyses
        (org_id,execution_id,request_id,request_sha256,source,reviewer_index,reviewer_agent,status)
        VALUES (${scope.org_id}::uuid,${execution}::uuid,${request}::uuid,${'a'.repeat(64)},
          ${source}::jsonb,0,${JSON.stringify(evalConfig.agents.trials[0])}::jsonb,'queued')`);
    },
    start: async () => {
      const row = await claimNextAnalysis(controller);
      return runControllerAnalysis({
        ...hostOf(controller),
        row,
        signal: signal(),
        shutdown: signal(),
      });
    },
    takeOver: () => claimNextAnalysis(next),
    owner: (execution: string) =>
      sql`SELECT controller_id AS owner FROM malm.analyses WHERE execution_id=${execution}::uuid`,
  };

  const cancelExecution = (execution: string) =>
    sql`UPDATE malm.executions SET cancel_requested_at=now(),cancel_requested_by_kind='api-key',
      cancel_requested_by_id='key_test' WHERE id=${execution}::uuid`;
  const jobs = [
    { kind: 'review', job: review, cancel: cancelExecution },
    { kind: 'preparation', job: preparation, cancel: cancelExecution },
    {
      kind: 'analysis',
      job: analysis,
      cancel: (execution: string) =>
        sql`UPDATE malm.analyses SET cancel_requested_at=now() WHERE execution_id=${execution}::uuid`,
    },
  ];
  let lastId = 80;
  const freshIds = () => {
    lastId += 1;
    return { execution: id(lastId), request: id(lastId + 100) };
  };
  const ownerOf = async (job: (typeof jobs)[number]['job'], execution: string) =>
    (await suite.admin.execute(job.owner(execution))).rows;

  /** Seeds and starts the job; `ended` is how its work ended. */
  const started = async (job: (typeof jobs)[number]['job'], execution: string, request: string) => {
    await job.seed(execution, request);
    held.state.signal = undefined;
    const ended = job.start(execution, request).then(
      () => 'returned',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    await vi.waitFor(() => {
      expect(held.state.signal !== undefined).toBe(true);
    });
    return { ended, aborted: () => held.state.signal?.aborted };
  };

  // First, while the database holds no work that its passes could claim.
  test('a controller whose lock session ends stops all its work', async () => {
    const loop = controllerLoop(hostOf(controller));
    loop.running = () => !loop.shutdown.signal.aborted;
    const coordinating = withDatabaseSession(
      pool,
      (session) => coordinateController(loop, session),
      () => {
        loop.shutdown.abort();
      },
    ).then(
      () => 'returned',
      () => 'failed',
    );
    const holders = sql`SELECT pid FROM pg_locks WHERE locktype='advisory' AND objsubid=1
      AND ((classid::bigint << 32) | objid::bigint)=hashtextextended(${`malm-controller:${controller}`},0)`;
    await vi.waitFor(async () => {
      expect((await suite.admin.execute(holders)).rows).toHaveLength(1);
    });
    expect(loop.shutdown.signal.aborted).toBe(false);
    await suite.admin.execute(sql`SELECT pg_terminate_backend(pid) FROM (${holders}) held`);
    await vi.waitFor(() => {
      expect(loop.shutdown.signal.aborted).toBe(true);
    });
    expect(await coordinating).toBe('failed');
    process.exitCode = undefined;
  }, 20_000);

  test.each(jobs)(
    'a $kind goes on through checks the database did not answer',
    async ({ job }) => {
      const { execution, request } = freshIds();
      await lockController();
      const { ended, aborted } = await started(job, execution, request);
      await missedCheck();
      await missedCheck();
      // Meanwhile another controller finds nothing to take: the lock is the ownership.
      await requeueStaleJobs(controllerLoop(hostOf(next), rethrow));
      expect(aborted()).toBe(false);
      await nextCheck();
      expect(aborted()).toBe(false);
      expect(await ownerOf(job, execution)).toStrictEqual([{ owner: controller }]);
      held.state.finish();
      expect(await ended).toBe('work finished');
    },
    20_000,
  );

  test.each(jobs)(
    'a $kind stops at the first answer after it was cancelled',
    async ({ job, cancel }) => {
      const { execution, request } = freshIds();
      const { ended, aborted } = await started(job, execution, request);
      await suite.admin.execute(cancel(execution));
      expect(aborted()).toBe(false);
      await nextCheck();
      expect(aborted()).toBe(true);
      expect(await ended).toBe('work aborted');
    },
    20_000,
  );

  test.each(jobs)(
    'a $kind stops at the first answer after its organization closed',
    async ({ job }) => {
      const { execution, request } = freshIds();
      const { ended, aborted } = await started(job, execution, request);
      const setStatus = (status: string) =>
        suite.admin.execute(sql`UPDATE malm.organizations SET status=${status}
          WHERE id=(SELECT org_id FROM malm.executions WHERE id=${execution}::uuid)`);
      await setStatus('suspended');
      try {
        expect(aborted()).toBe(false);
        await nextCheck();
        expect(aborted()).toBe(true);
        expect(await ended).toBe('work aborted');
      } finally {
        await setStatus('active');
      }
    },
    20_000,
  );

  test.each(jobs)(
    'a $kind stops at the first answer after another controller took it',
    async ({ job }) => {
      const { execution, request } = freshIds();
      const endSession = await lockController();
      const { ended, aborted } = await started(job, execution, request);
      await missedCheck();
      expect(aborted()).toBe(false);
      endSession();
      await vi.waitFor(async () => {
        await requeueStaleJobs(controllerLoop(hostOf(next), rethrow));
        expect(await ownerOf(job, execution)).not.toStrictEqual([{ owner: controller }]);
      });
      await job.takeOver(execution, request);
      await nextCheck();
      expect(aborted()).toBe(true);
      // The old run's last writes are refused, so the new owner's mark stands.
      await ended;
      expect(await ownerOf(job, execution)).toStrictEqual([{ owner: next }]);
    },
    20_000,
  );
});
