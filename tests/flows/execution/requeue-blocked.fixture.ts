import type * as Files from 'node:fs/promises';
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import {
  controllerExecutionActionSchema,
  controllerExecutionCheckpointSchema,
  controllerSavedIdentity,
} from '@malm/eval-contracts';
import { withDatabaseSession } from '../../../apps/api/src/database/connection.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { coordinateController } from '../../../apps/api/src/evals/executions/controller/loop.ts';
import { claimTrialAttempt } from '../../../apps/api/src/evals/executions/controller/ownership.ts';
import type * as Runtime from '../../../apps/api/src/evals/executions/controller/runtime.ts';
import { controllerAttemptDirectory } from '../../../apps/api/src/evals/executions/controller/runtime.ts';
import { prepareProviderLaunch } from '../../../apps/api/src/evals/executions/controller/runtime/provider.ts';
import type * as Saved from '../../../apps/api/src/evals/executions/controller/saved/main.ts';
import { enrollOrganization } from '../../support/organizations.fixture.ts';
import {
  config as evalConfig,
  controller,
  evaluation,
  id,
  manifest,
  org,
  other,
  trial,
  useActionsSuite,
} from './actions.fixture.ts';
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

type ParentAction = ReturnType<typeof controllerExecutionActionSchema.parse>;

// No job runs here: a start is only recorded.
const work = vi.hoisted(() => ({
  trials: vi.fn<typeof Runtime.runControllerTrials>(),
  saved: vi.fn<(loop: object, action: ParentAction) => Promise<void>>(),
  report: vi.fn<(job: { action: ParentAction }) => Promise<void>>(),
  preparation: vi.fn<(job: { action: ParentAction }) => Promise<void>>(),
  analysis: vi.fn<(job: { row: { org_id: string } }) => Promise<void>>(),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/runtime.ts', async (original) => ({
  ...(await original<typeof Runtime>()),
  runControllerTrials: work.trials,
}));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/main.ts', async (original) => ({
  ...(await original<typeof Saved>()),
  runControllerSaved: work.saved,
}));
vi.mock('../../../apps/api/src/evals/executions/controller/report/main.ts', () => ({
  runControllerReport: work.report,
}));
vi.mock('../../../apps/api/src/evals/executions/controller/preparation/main.ts', () => ({
  runControllerPreparation: work.preparation,
}));
vi.mock('../../../apps/api/src/evals/analysis/controller/main.ts', () => ({
  runControllerAnalysis: work.analysis,
}));

/**
 * The sealed provider helper: it fails until the file `reachable` exists, then finds no sandbox.
 * The file `slow` holds how long each answer takes; `hold` keeps the answer back while it exists.
 */
const helper = `
const fs = require('node:fs');
const request = JSON.parse(fs.readFileSync(0, 'utf8'));
const root = process.argv[1].split('/dist/')[0];
fs.appendFileSync(root + '/calls.log', request.action + '\\n');
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
if (fs.existsSync(root + '/slow')) wait(Number(fs.readFileSync(root + '/slow', 'utf8')));
while (fs.existsSync(root + '/hold')) wait(20);
fs.appendFileSync(root + '/answers.log', request.action + '\\n');
if (!fs.existsSync(root + '/reachable')) process.exit(1);
process.stdout.write(JSON.stringify({ found: false }));
`;
const otherEvaluation = id(5);
/** A second controller on the same database. */
export const neighbour = id(6);
/** More organizations with an unreachable provider, each with its own evaluation. */
export const manyOrganizations = [11, 12, 13, 14, 15].map((number) => ({
  orgId: id(number),
  evaluationId: id(number + 10),
}));
export const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );
export const soon = { timeout: 6000, interval: 50 };
/** Time for at least two passes. */
export const passes = () => delay(2500);

/** One real controller loop against PostgreSQL, a fake provider, and jobs that only record their start. */
export const useBlockedJobs = () => {
  const suite = useActionsSuite();
  let directory: string;
  let config: ReturnType<typeof controllerConfig>;

  beforeAll(async () => {
    for (const { orgId, evaluationId } of [
      { orgId: other, evaluationId: otherEvaluation },
      ...manyOrganizations,
    ]) {
      await enrollOrganization(suite.admin, orgId);
      await suite.admin.execute(
        sql`INSERT INTO malm.evaluations(id,org_id,config,inputs,created_by_kind,created_by_id)
        VALUES (${evaluationId}::uuid,${orgId}::uuid,
          ${JSON.stringify({ ...evalConfig, evaluation_id: evaluationId })}::jsonb,
          ${JSON.stringify(manifest)}::jsonb,'api-key','key_test')`,
      );
    }
  });
  beforeEach(async () => {
    directory = await mkdtemp(join(await realpath(tmpdir()), 'malm-blocked-'));
    const script = join(directory, 'dist/eval-runtime/execution/harbor/harbor-sandbox-control.py');
    await mkdir(dirname(script), { recursive: true });
    await writeFile(script, helper);
    config = controllerConfig({
      CONTROLLER_ID: controller,
      CONTROLLER_STATE_DIRECTORY: directory,
      CONTROLLER_RUNTIME_DIRECTORY: directory,
      CONTROLLER_PYTHON: process.execPath,
    });
    work.trials.mockReset().mockResolvedValue(undefined);
    for (const job of [work.saved, work.report, work.preparation, work.analysis]) {
      job.mockReset().mockRejectedValue(new Error('The job stopped.'));
    }
  });
  afterEach(async () => {
    await suite.admin.execute(sql`DELETE FROM malm.executions`);
    await rm(directory, { recursive: true, force: true });
  });

  /** The record of a provider sandbox that a job in `root` started, and the key to stop it. */
  const startedSandbox = async (root: string) => {
    const keyFile = join(root, 'control/provider-key');
    await mkdir(dirname(keyFile), { recursive: true });
    await writeFile(keyFile, '{}');
    await writeFile(
      join(root, 'provider-review.json'),
      JSON.stringify({
        provider: 'e2b',
        labels: { 'malm.io/review': 'stuck' },
        key_file: keyFile,
      }),
    );
    return root;
  };

  /** A trial that `holder` claimed before it stopped. */
  const claimedAttempt = async (
    number: number,
    { orgId = org, evaluationId = evaluation, holder = controller } = {},
  ) => {
    const execution = id(number),
      request = id(number + 100);
    await suite.insertExecution({
      execution,
      request,
      status: 'queued',
      queuedAttempt: true,
      preparation: true,
      orgId,
      evaluationId,
    });
    const scope = await claimTrialAttempt(suite.controllerDb, {
      org_id: orgId,
      execution_id: execution,
      trial_id: trial.trial_id,
      attempt: 1,
      request_id: request,
      controller_id: holder,
    });
    expect.assert(scope);
    return scope;
  };

  /** A claimed trial whose sandbox may still run. */
  const stuckAttempt = async (number: number, owner: Parameters<typeof claimedAttempt>[1] = {}) => {
    const scope = await claimedAttempt(number, owner);
    const root = controllerAttemptDirectory(config, scope);
    const keyFile = join(root, 'control/provider-key');
    await mkdir(dirname(keyFile), { recursive: true });
    await writeFile(keyFile, '{}');
    await prepareProviderLaunch({
      config,
      pool: suite.controllerDb,
      scope,
      root,
      signal: new AbortController().signal,
      provider: 'e2b',
      keyFile,
    });
    return root;
  };

  /** A claimed preparation, report or automatic review of the first organization. */
  const stuckAction = async (
    number: number,
    phase: 'preparation' | 'report' | 'saved',
    { artifact = config.CONTROLLER_RUNTIME_SHA256, holder = controller } = {},
  ) => {
    const execution = id(number),
      request = id(number + 100);
    await suite.insertExecution({
      execution,
      request,
      status: phase === 'preparation' ? 'preparing' : 'completed',
      report: phase !== 'preparation',
      state: 'started',
    });
    const action = controllerExecutionActionSchema.parse({
      protocol: 'controller_execution_action_v1',
      scope: {
        org_id: org,
        evaluation_id: id(3),
        execution_id: execution,
        request_id: request,
        controller_id: holder,
        action_revision: 1,
      },
      phase,
      state: 'claimed',
      artifact_sha256: artifact,
      ...(phase === 'saved' ? { automatic_trial_id: trial.trial_id } : {}),
      resources: {
        concurrency: 1,
        cpu_millis: 500,
        memory_mib: 768,
        disk_mib: 128,
        pids: 192,
        timeout_seconds: 0,
      },
    });
    await suite.admin.execute(sql`UPDATE malm.execution_states SET result_head=NULL,checkpoint=NULL,
      action=${phase === 'saved' ? null : JSON.stringify(action)}::jsonb
      WHERE execution_id=${execution}::uuid`);
    if (phase === 'saved') {
      await suite.admin.execute(sql`INSERT INTO malm.trial_actions
        (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint,automatic_action)
        SELECT execution_id,request_id,trial_id,org_id,attempt,'review','requested',${id(number + 200)}::uuid,
          checkpoint,${JSON.stringify(action)}::jsonb FROM malm.attempts WHERE execution_id=${execution}::uuid`);
    }
    const hash = canonicalJson(toJsonValue(action.scope)).hash.slice(0, 32);
    const folder = {
      preparation: join('preparations', hash),
      report: join('reports', hash),
      saved: join('saved', controllerSavedIdentity(action).id),
    }[phase];
    return { action, root: await startedSandbox(join(directory, folder)) };
  };

  /** An analysis of the first organization that was running when its controller stopped. */
  const stuckAnalysis = async (number: number, { holder = controller } = {}) => {
    const execution = id(number),
      request = id(number + 100),
      analysis = id(number + 200);
    const report = await suite.insertExecution({
      execution,
      request,
      status: 'completed',
      report: true,
      state: 'finished',
    });
    expect.assert(report);
    const checkpoint = {
      ...controllerExecutionCheckpointSchema.parse(
        JSON.parse(Buffer.from(report.bytes).toString('utf8')),
      ),
      result_entries: 1,
      result_pages: { key: 'results/page', sha256: 'd'.repeat(64), bytes: 1 },
    };
    const sealed = canonicalJson(toJsonValue(checkpoint));
    const source = {
      checkpoint: { ...report.ref, sha256: sealed.hash, bytes: sealed.bytes.length },
      manifest: checkpoint,
      config: evalConfig,
    };
    await suite.admin.execute(sql`INSERT INTO malm.analyses(id,org_id,execution_id,request_id,
      request_sha256,source,reviewer_index,reviewer_agent,status,controller_id,claimed_at)
      VALUES (${analysis}::uuid,${org}::uuid,${execution}::uuid,${request}::uuid,${'a'.repeat(64)},
        ${JSON.stringify(source)}::jsonb,0,${JSON.stringify(evalConfig.agents.trials[0])}::jsonb,
        'running',${holder}::uuid,now())`);
    const scope = {
      org_id: org,
      evaluation_id: id(3),
      execution_id: execution,
      request_id: analysis,
      controller_id: holder,
      action_revision: 1,
    };
    const hash = canonicalJson(toJsonValue(scope)).hash.slice(0, 32);
    return startedSandbox(join(directory, 'analyses', hash));
  };

  /** One queued trial of the second organization, whose sandboxes are fine. */
  const queueOther = (number: number) =>
    suite.insertExecution({
      execution: id(number),
      request: id(number + 100),
      status: 'queued',
      queuedAttempt: true,
      preparation: true,
      orgId: other,
      evaluationId: otherEvaluation,
    });
  const startedOrganizations = () =>
    work.trials.mock.calls.map(([start]) => start.claims[0]?.scope.org_id);

  const startedExecutions = () =>
    work.trials.mock.calls.map(([{ claims }]) => claims[0]?.scope.execution_id);

  const runningJobs: (() => void)[] = [];
  const endJobs = () => {
    for (const end of runningJobs.splice(0)) {
      end();
    }
  };

  /** Run a real controller loop while `check` watches it, then stop it. */
  const whileRunning = async (
    check: (loop: ReturnType<typeof controllerLoop>) => Promise<void>,
    started: Partial<ReturnType<typeof controllerLoop>> = {},
  ) => {
    const errors: unknown[] = [];
    const loop = {
      ...controllerLoop({ config, pool: suite.controllerDb, store: suite.store }, (error) =>
        errors.push(error),
      ),
      ...started,
    };
    loop.runtimeManifest = {
      ...loop.runtimeManifest,
      files: { 'dist/controller-analysis.js': { sha256: 'a'.repeat(64), bytes: 1 } },
    };
    loop.running = () => !loop.shutdown.signal.aborted;
    const running = withDatabaseSession(suite.controllerDb, (session) =>
      coordinateController(loop, session),
    );
    try {
      await check(loop);
    } finally {
      loop.shutdown.abort();
      endJobs();
      await running;
    }
    return errors;
  };
  const kinds = [
    { kind: 'trial', number: 400, seed: stuckAttempt },
    {
      kind: 'review',
      number: 410,
      seed: async (number: number, owner?: { holder: string }) =>
        (await stuckAction(number, 'saved', owner)).root,
    },
    {
      kind: 'report',
      number: 420,
      seed: async (number: number, owner?: { holder: string }) =>
        (await stuckAction(number, 'report', owner)).root,
    },
    {
      kind: 'preparation',
      number: 430,
      seed: async (number: number, owner?: { holder: string }) =>
        (await stuckAction(number, 'preparation', owner)).root,
    },
    { kind: 'analysis', number: 440, seed: stuckAnalysis },
  ];

  /** The controllers that hold a job of this run. */
  const holders = async (number: number) => {
    const { rows } = await suite.admin.execute(sql`
      SELECT controller_id::text AS holder FROM malm.attempts
        WHERE execution_id=${id(number)}::uuid AND released_at IS NULL AND controller_id IS NOT NULL
      UNION ALL SELECT automatic_action->'scope'->>'controller_id' FROM malm.trial_actions
        WHERE execution_id=${id(number)}::uuid AND automatic_action IS NOT NULL
      UNION ALL SELECT action->'scope'->>'controller_id' FROM malm.execution_states
        WHERE execution_id=${id(number)}::uuid AND action->>'state'='claimed'
      UNION ALL SELECT controller_id::text FROM malm.analyses
        WHERE execution_id=${id(number)}::uuid AND controller_id IS NOT NULL`);
    return rows.map(({ holder }) => holder);
  };

  /** Every start of a job of the first organization. */
  const starts = () =>
    [
      ...work.trials.mock.calls.flatMap(([{ claims }]) => claims.map(({ scope }) => scope.org_id)),
      ...work.saved.mock.calls.map(([, { scope }]) => scope.org_id),
      ...work.report.mock.calls.map(([{ action }]) => action.scope.org_id),
      ...work.preparation.mock.calls.map(([{ action }]) => action.scope.org_id),
      ...work.analysis.mock.calls.map(([{ row }]) => row.org_id),
    ].filter((started) => started === org);

  /** Jobs that start keep running until the controller stops. */
  const keepJobsRunning = () => {
    const untilStopped = () =>
      new Promise<void>((resolve) => {
        runningJobs.push(resolve);
      });
    for (const job of Object.values(work)) {
      job.mockReset().mockImplementation(untilStopped);
    }
  };
  const logged = async (name: 'calls.log' | 'answers.log') =>
    (await readFile(join(directory, name), 'utf8').catch(() => '')).split('\n').length - 1;
  /** The next background requeue takes longer than a pass. */
  const slowRetry = (loop: ReturnType<typeof controllerLoop>) => {
    for (const job of loop.waitingJobs.values()) {
      const { run } = job;
      job.run = async () => {
        await delay(2000);
        return run();
      };
    }
    loop.retryAfter.clear();
  };

  return {
    suite,
    kinds,
    claimedAttempt,
    stuckAttempt,
    stuckAction,
    queueOther,
    whileRunning,
    holders,
    starts,
    startedOrganizations,
    startedExecutions,
    keepJobsRunning,
    logged,
    slowRetry,
    config: () => config,
    /** Write a file the provider helper reads. */
    provider: (name: 'reachable' | 'slow' | 'hold', content = '') =>
      writeFile(join(directory, name), content),
    clearProvider: (name: 'slow' | 'hold') => rm(join(directory, name)),
  };
};
