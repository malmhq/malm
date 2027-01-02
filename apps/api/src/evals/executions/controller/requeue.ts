import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, inArray, isNotNull, notInArray, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import { controllerExecutionActionSchema, controllerSavedIdentity } from '@malm/eval-contracts';
import { attempts } from '../../database/tables/attempts.ts';
import { executionStates } from '../../database/tables/execution-states.ts';
import { executions } from '../../database/tables/executions.ts';
import { trialActions } from '../../database/tables/trial-actions.ts';
import { controllerLaunchFactSchema } from './config.schema.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import type { Database, Transaction } from '../../../database/connection.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import { controllerAttemptDirectory } from './runtime.ts';
import {
  attemptRow,
  ended,
  executionRow,
  now,
  requeueAllowed,
  resetAttempt,
  stateRow,
  type AttemptRef,
} from './requeue-rows.ts';
import { unsealCaptureTree } from './capture/files.ts';
import { stopSandboxesByLabel } from './sandbox/provider.ts';
import { optionalControllerFact } from './state.ts';
import { stopProviderReviews } from './reviewers/provider.ts';
import { stopUnrecordedSandbox } from './stop-unrecorded.ts';

/** A start that could not be checked leaves this mark beside the attempt directory, which requeue deletes. */
export const uncheckedStartMark = (root: string) => `${root}.unchecked-start`;

/**
 * Rerun, never resume: stop whatever sandbox carries the attempt's labels, delete its work
 * directory and put the attempt back in the queue from the start. Its controller mark is cleared,
 * so a late write from the old run no longer matches. Terminal and released attempts are left alone,
 * and so is this controller's applied capture, which only waits for its release.
 */
export const requeueAttempt = async (
  config: ExecutionControllerConfig,
  pool: Database,
  scope: AttemptRef,
) => {
  // Release still reads this folder, so decide before deleting anything.
  const kept = await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, scope.org_id);
    return client
      .select({ attempt: attempts.attempt })
      .from(attempts)
      .where(
        and(
          attemptRow(scope),
          or(
            isNotNull(attempts.released_at),
            inArray(attempts.status, [...ended]),
            and(
              sql`${attempts.capture}->>'state'='applied'`,
              eq(attempts.controller_id, config.CONTROLLER_ID),
            ),
          ),
        ),
      );
  });
  if (kept.length) {
    return;
  }
  const root = controllerAttemptDirectory(config, scope);
  const fact = await optionalControllerFact(
    root + '/launch-intent.json',
    controllerLaunchFactSchema,
  );
  const checked = fact
    ? await stopSandboxesByLabel(config, fact.operation)
    : await stopUnrecordedSandbox(config, pool, scope);
  // rm cannot empty the capture's read-only folders.
  await unsealCaptureTree(join(root, 'capture'));
  await rm(root, { recursive: true, force: true });
  if (!checked) {
    await writeFile(uncheckedStartMark(root), '');
  }
  await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, scope.org_id);
    await resetAttempt(client, config, scope);
  });
};

export type JobRef = { org_id: string; execution_id: string; trial_id: string | null };
type Action = z.infer<typeof controllerExecutionActionSchema>;

/** Where a parent action keeps its private work files. */
const actionDirectory = (config: ExecutionControllerConfig, action: Action) => {
  const base = config.CONTROLLER_STATE_DIRECTORY;
  const hash = canonicalJson(toJsonValue(action.scope)).hash.slice(0, 32);
  if (action.phase === 'preparation') {
    return join(base, 'preparations', hash);
  }
  return action.phase === 'report'
    ? join(base, 'reports', hash)
    : join(base, 'saved', controllerSavedIdentity(action).id);
};

/** The action this job holds, read under the organization's scope. */
const readHeldAction = (pool: Database, job: JobRef) =>
  pool.transaction(async (client) => {
    await scopeControllerSecrets(client, job.org_id);
    const [held] = job.trial_id
      ? await client
          .select({ action: trialActions.automatic_action })
          .from(trialActions)
          .where(
            and(
              eq(trialActions.org_id, job.org_id),
              eq(trialActions.execution_id, job.execution_id),
              eq(trialActions.trial_id, job.trial_id),
              isNotNull(trialActions.automatic_action),
            ),
          )
      : await client
          .select({ action: executionStates.action })
          .from(executionStates)
          .where(stateRow(job));
    return held?.action ?? null;
  });

/** Put the held work back in the queue: finished trial results stay, unfinished ones start over. */
const resetHeldAction = async (
  client: Transaction,
  config: ExecutionControllerConfig,
  { job, action }: { job: JobRef; action: Action },
) => {
  const { scope } = action;
  await client
    .select({ id: executions.id })
    .from(executions)
    .where(executionRow(scope))
    .for('update');
  const rows = and(
    eq(trialActions.org_id, scope.org_id),
    eq(trialActions.execution_id, scope.execution_id),
    eq(trialActions.request_id, scope.request_id),
    job.trial_id ? eq(trialActions.trial_id, job.trial_id) : undefined,
  );
  const read = JSON.stringify(toJsonValue(action));
  const allowed = requeueAllowed(sql`${scope.controller_id}`, config);
  // Another controller may have reset and reclaimed this action since it was read.
  const unchanged = job.trial_id
    ? await client
        .select({ id: trialActions.execution_id })
        .from(trialActions)
        .where(and(rows, allowed, sql`${trialActions.automatic_action}=${read}::jsonb`))
    : await client
        .select({ id: executionStates.execution_id })
        .from(executionStates)
        .where(and(stateRow(scope), allowed, sql`${executionStates.action}=${read}::jsonb`));
  if (!unchanged.length) {
    return false;
  }
  await client
    .update(trialActions)
    .set({
      state: 'queued',
      request_sha256: null,
      checkpoint: null,
      outcome: null,
      claimed_at: null,
    })
    .where(and(rows, notInArray(trialActions.state, ['verified', 'failed', 'cancelled'])));
  if (job.trial_id) {
    await client.update(trialActions).set({ automatic_action: null }).where(rows);
    return true;
  }
  // A report goes back to the finished trials it was claimed from, under the controller that
  // reclaims it; a preparation or saved action goes back to unclaimed.
  const next =
    action.phase === 'report'
      ? controllerExecutionActionSchema.parse({
          protocol: action.protocol,
          scope: { ...scope, controller_id: config.CONTROLLER_ID },
          phase: 'trials',
          state: 'finished',
          artifact_sha256: action.artifact_sha256,
          resources: action.resources,
        })
      : null;
  await client
    .update(executionStates)
    .set({ action: next, updated_at: now })
    .where(stateRow(scope));
  if (action.phase !== 'report') {
    await client
      .update(executions)
      .set({
        status: sql`CASE WHEN ${executions.cancel_requested_at} IS NOT NULL THEN 'stopping' ELSE 'queued' END`,
        updated_at: now,
      })
      .where(executionRow(scope));
  }
  return true;
};

/**
 * Rerun, never resume, for a parent action or automatic review: stop its provider-review
 * sandboxes by label, delete its work directory and reset it in place.
 */
export const requeueAction = async (
  config: ExecutionControllerConfig,
  pool: Database,
  job: JobRef,
) => {
  const action = await readHeldAction(pool, job);
  // A finished action and a report that settled on lost evidence are final; nothing reclaims them.
  if (
    !action ||
    action.state === 'finished' ||
    (action.phase === 'report' && action.state === 'unknown')
  ) {
    return false;
  }
  const directory = actionDirectory(config, action);
  await stopProviderReviews(config, directory);
  await rm(directory, { recursive: true, force: true });
  return pool.transaction(async (client) => {
    await scopeControllerSecrets(client, job.org_id);
    return resetHeldAction(client, config, { job, action });
  });
};
