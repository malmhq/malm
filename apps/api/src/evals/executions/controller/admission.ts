import { sql } from 'drizzle-orm';
import { kubernetesSandboxProvider } from '@malm/contracts';
import type { ControllerScope } from '@malm/eval-contracts';
import type { Database } from '../../../database/connection.ts';
import { countRowSchema } from '../records.schema.ts';
import { scopeControllerConnections } from './credential-gates.ts';
import { readControllerSandboxSelection } from './sandbox/selection.ts';
import { controllerKubernetesWork } from './config.kubernetes.ts';
import type { watchTrialPlacements } from './control.ts';
import { ControllerLaunchSkippedError } from './diagnostics.ts';
import { startControllerJob } from './jobs.ts';
import { recordControllerLaunchFailure } from './launch-failure.ts';
import type { ControllerLoop } from './loop-state.ts';
import { claimTrialWithinBudget } from './execution-budget.ts';
import { runControllerTrials } from './runtime.ts';
import {
  controllerBlockingLimit,
  controllerHasHeadroom,
  recordCapacityWait,
} from './runtime/capacity.ts';
import { measureControllerPhase } from './telemetry.ts';
import { pendingControllerAttempts } from './work.ts';

type PlacementWatch = ReturnType<typeof watchTrialPlacements>;
type ClaimedTrial = { scope: ControllerScope; claimedAt: number };

/**
 * The sandboxes one organization holds on a provider, counted from their live records.
 * The controller role is tenant-scoped, so this count sets `malm.org_id` first.
 */
export const controllerOrgSandboxCount = async (pool: Database, orgId: string) =>
  pool.transaction(async (client) => {
    await scopeControllerConnections(client, orgId);
    const rows = await client.execute(
      sql`SELECT count(*) AS count FROM malm.attempts
        WHERE org_id=${orgId}::uuid AND released_at IS NULL
        AND COALESCE(sandbox->>'kind', launch_intent->>'kind') <> ${kubernetesSandboxProvider}`,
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

/** Record the capacity wait on the execution; true while the host lacks headroom. */
const admissionBlocked = async (
  loop: ControllerLoop,
  pending: { org_id: string; execution_id: string },
) => {
  const { config, pool, scopes, parentActions } = loop;
  const blockingLimit = await controllerBlockingLimit(config, pool, {
    scopes: scopes.values(),
    admission: true,
    actions: parentActions.values(),
  });
  if (blockingLimit !== null) {
    if (loop.capacityWaitOn && loop.capacityWaitOn.execution_id !== pending.execution_id) {
      await recordCapacityWait(pool, loop.capacityWaitOn, null);
    }
    loop.capacityWaitOn = pending;
    await recordCapacityWait(pool, pending, blockingLimit);
    if (!loop.waitingForHeadroom) {
      console.log(
        JSON.stringify({
          event: 'controller_admission_waiting',
          reason: 'host_headroom',
        }),
      );
    }
    loop.waitingForHeadroom = true;
    return true;
  }
  if (loop.waitingForHeadroom) {
    console.log(JSON.stringify({ event: 'controller_admission_resumed' }));
    loop.waitingForHeadroom = false;
  }
  if (loop.capacityWaitOn) {
    await recordCapacityWait(pool, loop.capacityWaitOn, null);
    loop.capacityWaitOn = undefined;
  }
  return false;
};

/** True while this organization already holds its allowed provider sandboxes. */
const organizationAtSandboxCap = async (
  loop: ControllerLoop,
  pending: { org_id: string; execution_id: string },
  selection: Selection,
) => {
  if (selection.provider === kubernetesSandboxProvider) {
    return false;
  }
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
    console.log(JSON.stringify({ event: 'controller_admission_waiting', reason: 'sandbox_limit' }));
  }
  loop.capacityWaitOn = pending;
  return true;
};

/** Claim up to `extra` more attempts of the same execution to share the runtime. */
const claimRuntimeCompanions = async (
  loop: ControllerLoop,
  scope: ControllerScope,
  extra: number,
) => {
  const { config, pool, scopes, parentActions } = loop;
  const companions: ClaimedTrial[] = [];
  for (const next of await pendingControllerAttempts(
    pool,
    config.CONTROLLER_ID,
    scope.execution_id,
    extra,
  )) {
    if (
      !config.CONTROLLER_COMPUTE_IMAGE &&
      !(await controllerHasHeadroom(config, pool, {
        scopes: scopes.values(),
        admission: false,
        actions: parentActions.values(),
      }))
    ) {
      break;
    }
    const claimedAt = performance.now();
    const member = await claimTrialWithinBudget(pool, next);
    if (member) {
      companions.push({ scope: member, claimedAt });
    }
  }
  return companions;
};

const startTrialRuntime = (
  loop: ControllerLoop,
  {
    scope,
    members,
    placementWatch,
  }: { scope: ControllerScope; members: ClaimedTrial[]; placementWatch: PlacementWatch },
) => {
  const { config, pool, store, shutdown, active, runtimeManifest } = loop;
  startControllerJob(loop, {
    jobs: active,
    members: [scope, ...members.slice(1).map((member) => member.scope)],
    work: async () => {
      const launchSecretValues: string[] = [];
      try {
        await measureControllerPhase(
          'runtime',
          () =>
            runControllerTrials({
              config,
              pool,
              store,
              claims: members,
              shutdown: shutdown.signal,
              waitForPlacement: placementWatch.wait,
              stdio: runtimeManifest.controller_stdio === true,
              launchSecretValues,
            }),
          scope,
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
      }
    },
    backoffAfterSuccess: false,
  });
};

/** Claim and start one pending attempt, or say why this pass could not. */
type AdmissionPass = { admission: { admitted: number }; placementWatch: PlacementWatch };

const admitPending = async (
  loop: ControllerLoop,
  pending: Awaited<ReturnType<typeof pendingControllerAttempts>>[number],
  pass: AdmissionPass,
): Promise<'admitted' | 'skipped' | 'waiting' | 'blocked'> => {
  const { admission, placementWatch } = pass;
  const selection = await selectionFor(loop, pending.org_id);
  if (await organizationAtSandboxCap(loop, pending, selection)) {
    return 'waiting';
  }
  // A provider sandbox holds one attempt; host headroom bounds Kubernetes work only.
  if (
    selection.provider === kubernetesSandboxProvider &&
    controllerKubernetesWork(loop.config) &&
    (await admissionBlocked(loop, pending))
  ) {
    return 'blocked';
  }
  const claimedAt = performance.now();
  const scope = await claimTrialWithinBudget(loop.pool, pending);
  if (!scope) {
    return 'skipped';
  }
  admission.admitted++;
  const members = [{ scope, claimedAt }];
  const extra =
    selection.provider === kubernetesSandboxProvider
      ? Math.min(loop.config.CONTROLLER_TRIALS_PER_RUNTIME - 1, 32 - admission.admitted)
      : 0;
  if (extra > 0) {
    const companions = await claimRuntimeCompanions(loop, scope, extra);
    members.push(...companions);
    admission.admitted += companions.length;
  }
  startTrialRuntime(loop, { scope, members, placementWatch });
  return 'admitted';
};

const clearStaleCapacityWait = async (loop: ControllerLoop, waiting: boolean) => {
  if (waiting || !loop.capacityWaitOn || loop.waitingForHeadroom) {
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
    waiting ||= action === 'waiting' || action === 'blocked';
    progress ||= action === 'admitted';
    if (action === 'blocked' || pass.admission.admitted >= 32) {
      break;
    }
  }
  await clearStaleCapacityWait(loop, waiting);
  return progress;
};

/** Admit up to 32 new trial attempts per pass while admission is enabled. */
export const admitTrialAttempts = async (
  loop: ControllerLoop,
  admitting: boolean,
  placementWatch: PlacementWatch,
) => {
  resetSandboxSelections();
  const pass: AdmissionPass = { admission: { admitted: 0 }, placementWatch };
  for (let round = 0; admitting && round < 32 && pass.admission.admitted < 32; round++) {
    if (!(await admitTrialRound(loop, pass))) {
      break;
    }
  }
};
