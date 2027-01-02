import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { sandboxIntentLabel } from '@malm/eval-contracts';
import type { Database } from '../../../database/connection.ts';
import { controllerLogger } from '../../../observability/logger.ts';
import { attempts } from '../../database/tables/attempts.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import { ControllerOperationError } from './diagnostics.ts';
import { attemptRow, type AttemptRef } from './requeue-rows.ts';
import { controllerAttemptDirectory } from './runtime.ts';
import { providerAttemptLabels, providerOperation } from './runtime/provider.ts';
import { sandboxProviderKeyRejected } from './sandbox/provider-errors.ts';
import {
  providerKeyPath,
  readSandboxCredentials,
  removeProviderKeyFile,
  sandboxProviderProfile,
  writeProviderKeyFile,
} from './sandbox/provider-profile.ts';
import { stopSandboxesByLabel } from './sandbox/provider.ts';
import { readControllerSandboxSelection } from './sandbox/selection.ts';

/**
 * Attempts whose stop failed once. Entries stay, so a replaced run, which tries all its attempts
 * again, waits once for each.
 */
const failedOnce = new Set<string>();

const keyRejected = (error: unknown) =>
  error instanceof ControllerOperationError && error.code === 'SANDBOX_PROVIDER_KEY_REJECTED';

/** The launch recorded in the row of an attempt this controller itself holds. */
const recordedLaunch = async (
  config: ExecutionControllerConfig,
  pool: Database,
  scope: AttemptRef,
) => {
  const [row] = await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, scope.org_id);
    return client
      .select({ intent: attempts.launch_intent, request_id: attempts.request_id })
      .from(attempts)
      .where(and(attemptRow(scope), eq(attempts.controller_id, config.CONTROLLER_ID)));
  });
  const intentId = row?.intent?.labels[sandboxIntentLabel];
  return row?.intent && intentId
    ? {
        provider: row.intent.kind,
        intentId,
        scope: { ...scope, request_id: row.request_id, controller_id: config.CONTROLLER_ID },
      }
    : null;
};

/**
 * Stop the sandbox of an attempt whose directory was lost with the controller's disk, from its row.
 * The first failed check throws, so the attempt waits like any other. A second one, or a key that is
 * gone, lets it go on. Resolves false when the provider could not be checked.
 */
export const stopUnrecordedSandbox = async (
  config: ExecutionControllerConfig,
  pool: Database,
  ref: AttemptRef,
) => {
  const launch = await recordedLaunch(config, pool, ref);
  if (!launch || !sandboxProviderProfile(launch.provider).canFindAndDelete) {
    return true;
  }
  const { provider } = launch;
  const root = controllerAttemptDirectory(config, ref);
  let asked = false;
  try {
    const selection = await readControllerSandboxSelection(pool, ref.org_id);
    if (selection.provider !== provider) {
      throw sandboxProviderKeyRejected(
        `The organization no longer uses the ${provider} sandbox, so its key is not known.`,
      );
    }
    const credentials = await readSandboxCredentials({
      config,
      pool,
      orgId: ref.org_id,
      selection,
    });
    asked = true;
    const keyFile = await writeProviderKeyFile(root, credentials);
    await stopSandboxesByLabel(config, providerOperation({ config, root, keyFile, ...launch }));
    return true;
  } catch (error) {
    await removeProviderKeyFile(config, providerKeyPath(root));
    const keyGone = !asked && keyRejected(error);
    if (!keyGone && !failedOnce.has(root)) {
      failedOnce.add(root);
      throw error;
    }
    // Lost with the disk too; the requeue leaves its mark in it.
    await mkdir(dirname(root), { recursive: true });
    controllerLogger.warn({
      event: 'controller_sandbox_leftover_unverified',
      provider,
      labels: providerAttemptLabels(launch.scope),
    });
    return false;
  }
};
