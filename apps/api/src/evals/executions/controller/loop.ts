import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { assertRestrictedRole } from '../../../database/connection.ts';
import type { Database, DatabaseSession } from '../../../database/connection.ts';
import { admitTrialAttempts } from './admission.ts';
import { startNextAnalysis } from './analysis-jobs.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import type { ControllerLoop } from './loop-state.ts';
import {
  materializeControllerExecution,
  pendingControllerMaterializations,
} from './materialization.ts';
import {
  readControllerAnalysisWaiting,
  readControllerCounts,
  readControllerReviewWaiting,
} from './monitoring.ts';
import { controllerGateRowSchema } from './ownership.schema.ts';
import { activeModelSecretNames, modelSecretActive } from './model-secret.ts';
import { claimNewParentAction } from './parent-claims.ts';
import { launchParentAction } from './parent-jobs.ts';
import { endReplacedReleaseExecutions } from './release-replaced.ts';
import {
  requeueOwnAttempts,
  requeueOwnJobs,
  requeueStaleAttempts,
  requeueStaleJobs,
} from './requeue.ts';
import { controllerAttemptsDirectory } from './runtime.ts';
import { removeLeftoverCredentials } from './runtime/credentials.ts';
import { deleteHeldProviderSecrets, loadHeldProviderSecrets } from './sandbox/model-secret.ts';
import type { HeldProviderSecret } from './sandbox/model-secret.schema.ts';
import { readSandboxCredentials } from './sandbox/provider-profile.ts';
import { resumePendingRecoveries } from './trial-finalize.ts';
import { controllerLogger } from '../../../observability/logger.ts';
import { InvariantError } from '@malm/contracts';

/** The variables of the sandbox a model key was pushed to, for taking it back from that provider. */
export const providerCredentialsReader =
  (config: ExecutionControllerConfig, pool: Database) =>
  ({ orgId, sandbox }: HeldProviderSecret) =>
    readSandboxCredentials({ config, pool, orgId, selection: sandbox });

const clearExpiredRetries = (retryAfter: Map<string, number>) => {
  for (const [key, time] of retryAfter) {
    if (time <= Date.now()) {
      retryAfter.delete(key);
    }
  }
};

/** Refresh the metrics counts in the background, at most every five seconds. */
const refreshControllerCounts = (loop: ControllerLoop) => {
  const { config, pool, scopes } = loop;
  if (!loop.countJob && Date.now() >= loop.countRetryAt) {
    loop.countJob = Promise.all([
      readControllerCounts(
        pool,
        config.CONTROLLER_ID,
        [...scopes.values()]
          .filter((value) => value.runtimeUnit !== undefined)
          .map((value) => value.scope),
      ),
      readControllerAnalysisWaiting(pool),
      readControllerReviewWaiting(pool),
    ])
      .then(([value, oldestWaitingSeconds, reviewOldestWaitingSeconds]) => {
        loop.counts = value;
        loop.analysisOldestWaitingSeconds = oldestWaitingSeconds;
        loop.reviewOldestWaitingSeconds = reviewOldestWaitingSeconds;
        loop.observedAt = Date.now();
        loop.countsHealthy = true;
      })
      .catch(() => {
        loop.countsHealthy = false;
      })
      .finally(() => {
        loop.countRetryAt = Date.now() + 5000;
        loop.countJob = undefined;
      });
  }
};

/** One coordination pass: parent actions, analysis, materialization, recovery, admission. */
const runControllerIteration = async (loop: ControllerLoop) => {
  const { config, pool, shutdown, retryAfter, report } = loop;
  clearExpiredRetries(retryAfter);
  refreshControllerCounts(loop);
  if (!loop.ownAttemptsRequeued) {
    await requeueOwnAttempts(config, pool);
    await requeueOwnJobs(config, pool);
    loop.ownAttemptsRequeued = true;
  }
  await requeueStaleAttempts(config, pool);
  await requeueStaleJobs(config, pool);
  // Before any work starts: an upgrade strands executions pinned to the replaced release.
  await endReplacedReleaseExecutions(loop);
  const parent = await claimNewParentAction(loop);
  if (parent) {
    launchParentAction(loop, parent);
  }
  await startNextAnalysis(loop);
  for (const item of await pendingControllerMaterializations(pool)) {
    shutdown.signal.throwIfAborted();
    await materializeControllerExecution(pool, item.org_id, item.execution_id);
  }
  await resumePendingRecoveries(loop);
  await admitTrialAttempts(loop);
  if (!retryAfter.has('provider-secrets')) {
    retryAfter.set('provider-secrets', Date.now() + 60_000);
    await deleteHeldProviderSecrets({
      config,
      providerCredentialsOf: providerCredentialsReader(config, pool),
      report,
      stillActive: ({ orgId, secretId }) => modelSecretActive(pool, orgId, secretId),
    });
  }
};

/** Hold the controller's advisory lock and run coordination passes until shutdown. */
export const coordinateController = async (loop: ControllerLoop, session: DatabaseSession) => {
  const { config, pool, shutdown, active, control, parentJobs, running, report } = loop;
  const locked = controllerGateRowSchema.parse(
    (
      await session.execute(
        sql`SELECT pg_try_advisory_lock(hashtextextended(${'malm-controller:' + config.CONTROLLER_ID},0)) AS live`,
      )
    ).rows[0],
  );
  if (!locked.live) {
    throw new InvariantError('Another host already owns this execution controller.');
  }
  const connectionWatch = (async () => {
    while (running()) {
      await delay(5000, undefined, { signal: shutdown.signal }).catch(() => {});
      if (running()) {
        await session.execute(sql`SELECT 1`);
      }
    }
  })().catch(() => {
    process.exitCode = 1;
    shutdown.abort();
  });
  try {
    await assertRestrictedRole(pool, 'malm_controller');
    controllerLogger.info({
      event: 'controller_started',
      controller_id: config.CONTROLLER_ID,
    });
    await removeLeftoverCredentials(
      config.CONTROLLER_STATE_DIRECTORY,
      join(controllerAttemptsDirectory, '*', '*', '*'),
    ).catch(report);
    // A restarted controller owns no running job, so every model key an earlier process pushed goes back.
    await loadHeldProviderSecrets(config)
      .then(() =>
        deleteHeldProviderSecrets({
          config,
          providerCredentialsOf: providerCredentialsReader(config, pool),
          report,
          orgModelSecretNames: (orgId) => activeModelSecretNames(pool, orgId),
        }),
      )
      .catch(report);
    while (running()) {
      try {
        await runControllerIteration(loop);
        loop.lastPassAt = Date.now();
      } catch (error) {
        await report(error);
      }
      await delay(1000, undefined, { signal: shutdown.signal }).catch(() => {});
    }
  } finally {
    shutdown.abort();
    await Promise.allSettled([...active.values(), ...control.values(), ...parentJobs.values()]);
    // A stopped controller leaves no key in the provider project; the next run pushes it again.
    await deleteHeldProviderSecrets({
      config,
      providerCredentialsOf: providerCredentialsReader(config, pool),
      report,
      orgModelSecretNames: (orgId) => activeModelSecretNames(pool, orgId),
    }).catch(report);
    await connectionWatch;
  }
};
