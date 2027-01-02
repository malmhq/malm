import { and, eq, sql } from 'drizzle-orm';
import type { ControllerScope } from '@malm/eval-contracts';
import { attempts } from '../../database/tables/attempts.ts';
import { boundRecoveryFailures } from './capture/failure.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import type { ReportScope } from './diagnostics.ts';
import type { ControllerLoop, HeldJob } from './loop-state.ts';
import { attemptKey } from './ownership.ts';
import { requeueAnalysis } from './requeue-analysis.ts';
import { requeueAction, requeueAttempt, type JobRef } from './requeue.ts';
import { automaticReviewKey } from './reviews.ts';
import { controllerAttemptDirectory } from './runtime.ts';
import { pendingControllerRecoveries } from './work.ts';

const retryMs = 10_000;
const jobPage = 100;

/** The key of a run that an upgrade stranded and this controller still has to end. */
export const replacedPrefix = 'replaced:';

/** True while a job must not be claimed: its requeue, or the end of its replaced run, still waits. */
export const jobWaits = ({ waitingJobs }: ControllerLoop, key: string, execution: string) =>
  waitingJobs.has(key) || waitingJobs.has(replacedPrefix + execution);

/** Run one held job. One that fails is reported, stays held and waits for its retry. */
const runHeldJob = async (loop: ControllerLoop, job: HeldJob) => {
  const { waitingJobs, retryAfter, report } = loop;
  try {
    const reset = await job.run();
    waitingJobs.delete(job.key);
    return reset === true;
  } catch (error) {
    // Last in line, so the next retry goes to the job that has waited longest.
    waitingJobs.delete(job.key);
    waitingJobs.set(job.key, job);
    retryAfter.set(job.key, Date.now() + retryMs);
    await report(error, job.scope, job.trial);
    return false;
  }
};

/**
 * Run held jobs in this pass until one fails; then the rest wait for the background. A provider may
 * take 30 s to fail, so a pass spends that once, however many jobs and organizations are stuck.
 */
export const runHeldJobs = async (loop: ControllerLoop, jobs: HeldJob[]) => {
  const { parentJobs, shutdown, waitingJobs } = loop;
  let changed = false;
  for (const job of jobs) {
    shutdown.signal.throwIfAborted();
    if (waitingJobs.has(job.key) || parentJobs.has(job.key)) {
      continue;
    }
    if (waitingJobs.size) {
      waitingJobs.set(job.key, job);
    } else {
      changed = (await runHeldJob(loop, job)) || changed;
    }
  }
  return changed;
};

/** Retry waiting jobs in the background: one at a time per organization, until one fails. */
export const retryWaitingJobs = (loop: ControllerLoop) => {
  const { parentJobs, retryAfter, shutdown, waitingJobs } = loop;
  // Ending a run of a replaced release clears its held action, and with it the way to the sandbox.
  for (const { execution } of waitingJobs.values()) {
    if (execution) {
      retryAfter.set(replacedPrefix + execution, Date.now() + retryMs);
    }
  }
  const ready = Map.groupBy(
    [...waitingJobs.values()].filter(({ key }) => !retryAfter.has(key)),
    ({ org }) => org,
  );
  const retry = async (jobs: HeldJob[]) => {
    for (const job of jobs) {
      if (shutdown.signal.aborted) {
        return;
      }
      await runHeldJob(loop, job);
      if (waitingJobs.has(job.key)) {
        return;
      }
    }
  };
  for (const [org, jobs] of ready) {
    const key = 'requeue:' + org;
    if (!parentJobs.has(key)) {
      parentJobs.set(
        key,
        retry(jobs).finally(() => parentJobs.delete(key)),
      );
    }
  }
};

const actionJob = (
  { config, pool }: ControllerLoop,
  action: JobRef,
  scope?: ReportScope,
): HeldJob => ({
  key: action.trial_id
    ? automaticReviewKey(action.execution_id, action.trial_id)
    : 'parent:' + action.execution_id,
  org: action.org_id,
  execution: action.execution_id,
  scope,
  trial: action.trial_id ?? undefined,
  run: () => requeueAction(config, pool, action),
});

/** Requeue a parent action or automatic review that failed on this live controller. */
export const requeueFailedAction = (loop: ControllerLoop, action: JobRef, scope: ReportScope) =>
  runHeldJob(loop, actionJob(loop, action, scope));

/** Whether the task of an attempt this controller holds never started. */
const neverStarted = ({ pool }: ControllerLoop, scope: ControllerScope) =>
  pool.transaction(async (client) => {
    await scopeControllerSecrets(client, scope.org_id);
    const [row] = await client
      .select({ started: attempts.may_have_started })
      .from(attempts)
      .where(and(attemptKey(scope), eq(attempts.controller_id, scope.controller_id)));
    return row?.started === false;
  });

/** An own attempt reruns from the start; one that never started ends after the usual failure limit. */
const requeueOwnAttempt = async (loop: ControllerLoop, scope: ControllerScope) => {
  const requeue = async () => {
    await requeueAttempt(loop.config, loop.pool, scope);
    return 'requeued';
  };
  return (await neverStarted(loop, scope))
    ? boundRecoveryFailures(loop, scope, requeue)
    : requeue();
};

/** On restart this controller owns no running job: requeue every attempt it still holds. */
export const requeueOwnAttempts = async (loop: ControllerLoop) => {
  const { config, pool } = loop;
  let after: Pick<ControllerScope, 'execution_id' | 'trial_id' | 'attempt'> | undefined;
  for (;;) {
    const page = await pendingControllerRecoveries(pool, config.CONTROLLER_ID, after);
    await runHeldJobs(
      loop,
      page.map((scope) => ({
        key: controllerAttemptDirectory(config, scope),
        org: scope.org_id,
        scope,
        run: () => requeueOwnAttempt(loop, scope),
      })),
    );
    after = page.at(-1);
    if (page.length < 32 || !after) {
      return;
    }
  }
};

/** One page of stale actions, reviews and analyses; an `owner` also lists that controller's own. */
const listJobs = async (loop: ControllerLoop, owner: string | null) => {
  const { config, pool } = loop;
  const actions = await pool.execute(
    sql`SELECT * FROM malm.pending_controller_stale_actions(${owner}::uuid, ${jobPage})`,
  );
  const analyses = await pool.execute(
    sql`SELECT * FROM malm.pending_controller_stale_analyses(${owner}::uuid, ${jobPage})`,
  );
  const jobs = [
    ...actions.rows.map((row) =>
      actionJob(loop, {
        org_id: String(row['org_id']),
        execution_id: String(row['execution_id']),
        trial_id: typeof row['trial_id'] === 'string' ? row['trial_id'] : null,
      }),
    ),
    ...analyses.rows.map((row): HeldJob => {
      const org = String(row['org_id']);
      const id = String(row['analysis_id']);
      return {
        key: 'analysis:' + id,
        org,
        run: () => requeueAnalysis(config, pool, { org_id: org, analysis_id: id }),
      };
    }),
  ];
  return { jobs, full: [actions, analyses].some(({ rows }) => rows.length === jobPage) };
};

/**
 * On restart this controller owns no running job: requeue every action, review and analysis it
 * still holds. Resolves false when waiting jobs fill the page, so the next pass looks again.
 */
export const requeueOwnJobs = async (loop: ControllerLoop) => {
  for (;;) {
    const { jobs, full } = await listJobs(loop, loop.config.CONTROLLER_ID);
    if (!(await runHeldJobs(loop, jobs))) {
      return !full;
    }
  }
};

/**
 * Another controller's jobs are free to take once that controller's database lock is gone. Every
 * pass lists them again, so one that fails only backs off and the rest wait for the next pass.
 */
export const requeueStaleJobs = async (loop: ControllerLoop) => {
  const { config, pool, retryAfter, shutdown, report } = loop;
  const stale = await pool.execute(sql`SELECT * FROM malm.pending_controller_stale_attempts(100)`);
  const trials = stale.rows.map((row): HeldJob => {
    const scope = {
      org_id: String(row['org_id']),
      execution_id: String(row['execution_id']),
      trial_id: String(row['trial_id']),
      attempt: Number(row['attempt']),
    };
    return {
      key: controllerAttemptDirectory(config, scope),
      org: scope.org_id,
      run: () => requeueAttempt(config, pool, scope),
    };
  });
  const { jobs } = await listJobs(loop, null);
  for (const job of [...trials, ...jobs]) {
    shutdown.signal.throwIfAborted();
    if (retryAfter.has(job.key)) {
      continue;
    }
    try {
      await job.run();
    } catch (error) {
      retryAfter.set(job.key, Date.now() + retryMs);
      await report(error);
      return;
    }
  }
};
