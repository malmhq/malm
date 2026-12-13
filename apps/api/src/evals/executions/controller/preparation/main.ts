import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { Database } from '../../../../database/connection.ts';
import { controllerPreparationRequest } from '@malm/eval-contracts';
import type { controllerExecutionActionSchema } from '@malm/eval-contracts';
import { readControllerActionWork, markControllerActionUncertain } from '../actions/ownership.ts';
import type { z } from 'zod';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { pinnedControllerRuntime } from '../release.ts';
import { stageControllerInputs } from './inputs.ts';
import { claimCredentials, heartbeat } from './claim.ts';
import type { ActionWork, PreparationContext } from './context.ts';
import { finishLocalPreparation, launchLocalPreparation } from './local.ts';

/** A preparation is open only while it has no accepted candidate and its action is unfinished. */
const preparationOpen = (work: ActionWork) =>
  !work.prepared_image &&
  work.controller_action.phase === 'preparation' &&
  work.controller_action.state !== 'finished';

/** The controller's own container prepares the candidate and records it, or closes with a cause. */
const closeFailedGrant = async (context: PreparationContext, error: unknown) => {
  try {
    await finishLocalPreparation(context, error);
  } catch (closeError) {
    await markControllerActionUncertain(context.pool, context.action.scope);
    throw closeError;
  }
};

/** One durable preparation grant. */
export const runControllerPreparation = async ({
  config,
  pool,
  store,
  action,
  signal,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  store: ObjectStore;
  action: z.infer<typeof controllerExecutionActionSchema>;
  signal: AbortSignal;
}) => {
  const scope = action.scope;
  const work = await readControllerActionWork(pool, scope);
  if (!preparationOpen(work)) {
    return;
  }
  const { runtime } = await pinnedControllerRuntime(config, action.artifact_sha256);
  const hash = canonicalJson(toJsonValue(scope)).hash.slice(0, 32);
  const directory = join(config.CONTROLLER_STATE_DIRECTORY, 'preparations', hash);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const grant = {
    config,
    pool,
    action,
    runtime,
    directory,
    unit: `malm-preparation-${hash}`,
    signal,
  };
  const claimedCredentials = await claimCredentials(grant, work);
  const request = controllerPreparationRequest(
    scope,
    work.config,
    work.input_manifest.sha256,
    action.resources,
  );
  if (config.CONTROLLER_PROTECTED_ADDRESSES.length) {
    request.protected_addresses = config.CONTROLLER_PROTECTED_ADDRESSES;
  }
  const lifetime = new AbortController();
  const context: PreparationContext = {
    ...grant,
    request,
    signal: AbortSignal.any([signal, lifetime.signal]),
  };
  const lease = heartbeat(context, { work, policy: claimedCredentials?.policy, lifetime });
  try {
    if (work.controller_action.state === 'claimed' && work.eligible) {
      await stageControllerInputs(
        store,
        config.S3_BUCKET,
        scope,
        work.input_manifest,
        context.signal,
      );
      context.signal.throwIfAborted();
      await launchLocalPreparation(context, claimedCredentials?.environment);
    }
    await finishLocalPreparation(context);
  } catch (error) {
    await closeFailedGrant(context, error);
  } finally {
    lifetime.abort();
    await lease;
  }
};
