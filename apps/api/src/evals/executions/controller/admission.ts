import { sql } from 'drizzle-orm';
import type { ControllerScope } from '@malm/eval-contracts';
import type { Database } from '../../../database/connection.ts';
import { countRowSchema } from '../records.schema.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import { readControllerSandboxSelection } from './sandbox/selection.ts';
import { ControllerLaunchSkippedError } from './diagnostics.ts';
import { startControllerJob } from './jobs.ts';
import { recordControllerLaunchFailure } from './launch-failure.ts';
import type { ControllerLoop } from './loop-state.ts';
import { claimTrialWithinBudget } from './execution-budget.ts';
import { runControllerTrials } from './runtime.ts';
import { recordCapacityWait } from './runtime/capacity.ts';
import { controllerTelemetry, measureControllerPhase } from './telemetry.ts';
import { controllerTraceparent, pendingControllerAttempts } from './work.ts';
import { controllerLogger } from '../../../observability/logger.ts';

/**
 * The sandboxes one organization holds, counted from claimed attempts that are not released;
 * queued attempts hold none.
 * The controller role is tenant-scoped, so this count sets `malm.org_id` first.
 */
export const controllerOrgSandboxCount = async (pool: Database, orgId: string) =>
  pool.transaction(async (client) => {
    await scopeControllerSecrets(client, orgId);
    const rows = await client.execute(
      sql`SELECT count(*) AS count FROM malm.attempts
        WHERE org_id=${orgId}::uuid AND controller_id IS NOT NULL AND released_at IS NULL`,
    );
    return countRowSchema.parse(rows.rows[0]).count;
  });

type Selection = Awaited<ReturnType<typeof readControllerSandboxSelection>>;
const selections = new Map<string, Selection>();

/** The organization's sandbox choice, read once per pass rather than per attempt. */
const selectionFor = async (loop: ControllerLoop, orgId: string) => {
  const known = selections.get(orgId);
  if (known) {
    return known;
  }
  const selection = await readControllerSandboxSelection(loop.pool, orgId);
  selections.set(orgId, selection);
  return selection;
};

export const resetSandboxSelections = () => {
  selections.clear();
};

/** True while this organization already holds its allowed sandboxes. */
const organizationAtSandboxCap = async (
  loop: ControllerLoop,
  pending: { org_id: string; execution_id: string },
) => {
  const { config, pool } = loop;
  if (
    (await controllerOrgSandboxCount(pool, pending.org_id)) < config.CONTROLLER_SANDBOXES_PER_ORG
  ) {
    return false;
  }
  await recordCapacityWait(pool, pending, {
    limit: 'sandboxes',
    limit_count: config.CONTROLLER_SANDBOXES_PER_ORG,
  });
  if (loop.capacityWaitOn?.execution_id !== pending.execution_id) {
    controllerLogger.info({
      event: 'controller_admission_waiting',
      reason: 'sandbox_limit',
      organization_id: pending.org_id,
      execution_id: pending.execution_id,
    });
  }
  loop.capacityWaitOn = pending;
  return true;
};

const startTrialRuntime = (
  loop: ControllerLoop,
  { scope, members }: { scope: ControllerScope; members: { scope: ControllerScope }[] },
) => {
  const { config, pool, store, shutdown, active, runtimeManifest } = loop;
  startControllerJob(loop, {
    jobs: active,
    members: [scope],
    work: async () => {
      const launchSecretValues: string[] = [];
      const span = controllerTelemetry.consumer(
        'controller.attempt',
        // A missing trace context only starts a new trace; it never fails the attempt.
        (await controllerTraceparent(pool, scope).catch(() => null)) ?? undefined,
      );
      span.setAttributes({
        'malm.organization.id': scope.org_id,
        'malm.execution.id': scope.execution_id,
        'malm.trial.id': scope.trial_id,
        'malm.attempt': scope.attempt,
      });
      try {
        await controllerTelemetry.run(span, () =>
          measureControllerPhase(
            'runtime',
            () =>
              runControllerTrials({
                config,
                pool,
                store,
                claims: members,
                shutdown: shutdown.signal,
                stdio: runtimeManifest.controller_stdio === true,
                launchSecretValues,
              }),
            scope,
          ),
        );
      } catch (error) {
        if (!shutdown.signal.aborted) {
          await recordControllerLaunchFailure(
            config,
            error instanceof ControllerLaunchSkippedError
              ? error.scopes
              : members.map((member) => member.scope),
            { error, secretValues: launchSecretValues },
          );
        }
        throw error;
      } finally {
        span.end();
      }
    },
    backoffAfterSuccess: false,
  });
};

/** Claim and start one pending attempt, or say why this pass could not. */
type AdmissionPass = { admission: { admitted: number } };

const admitPending = async (
  loop: ControllerLoop,
  pending: Awaited<ReturnType<typeof pendingControllerAttempts>>[number],
  pass: AdmissionPass,
): Promise<'admitted' | 'skipped' | 'waiting'> => {
  const { admission } = pass;
  await selectionFor(loop, pending.org_id);
  if (await organizationAtSandboxCap(loop, pending)) {
    return 'waiting';
  }
  const scope = await claimTrialWithinBudget(loop.pool, pending);
  if (!scope) {
    return 'skipped';
  }
  admission.admitted++;
  startTrialRuntime(loop, { scope, members: [{ scope }] });
  return 'admitted';
};

const clearStaleCapacityWait = async (loop: ControllerLoop, waiting: boolean) => {
  if (waiting || !loop.capacityWaitOn) {
    return;
  }
  await recordCapacityWait(loop.pool, loop.capacityWaitOn, null);
  loop.capacityWaitOn = undefined;
};

/** One pass over pending attempts; returns whether any attempt was admitted. */
const admitTrialRound = async (loop: ControllerLoop, pass: AdmissionPass) => {
  const { config, pool, shutdown } = loop;
  let progress = false;
  let waiting = false;
  for (const pending of await pendingControllerAttempts(pool, config.CONTROLLER_ID)) {
    shutdown.signal.throwIfAborted();
    const action = await admitPending(loop, pending, pass);
    waiting ||= action === 'waiting';
    progress ||= action === 'admitted';
    if (pass.admission.admitted >= 32) {
      break;
    }
  }
  await clearStaleCapacityWait(loop, waiting);
  return progress;
};

/** Admit up to 32 new trial attempts per pass. */
export const admitTrialAttempts = async (loop: ControllerLoop) => {
  resetSandboxSelections();
  const pass: AdmissionPass = { admission: { admitted: 0 } };
  for (let round = 0; round < 32 && pass.admission.admitted < 32; round++) {
    if (!(await admitTrialRound(loop, pass))) {
      break;
    }
  }
};
