import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import type { Database } from '../../../../database/connection.ts';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import { trialCapturePrefix, trialCaptureStaging } from './verify.ts';
import { sandboxProofSchema } from '@malm/eval-contracts';
import type { ControllerScope } from '@malm/eval-contracts';
import { readAcknowledgedTrialCapture, releaseCapturedTrial } from './plans-release.ts';
import { controllerLaunchFactSchema } from '../config.schema.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerAttemptDirectory } from '../runtime.ts';
import { removeDeliveredCredentials } from '../runtime/credentials.ts';
import { readControllerFact, optionalControllerFact, saveControllerFact } from '../state.ts';
import { sandbox } from '../sandbox/adapter.ts';
import { releaseProves } from '../sandbox/identity.ts';
import { readTrialReleaseReceipt, acknowledgeTrialReleaseReceipt } from './receipts.ts';
import { controllerReleaseReceiptSchema } from './capture.schema.ts';
import { observeAfterRelease } from '../observation-lifecycle.ts';

type CommittedRelease = NonNullable<Awaited<ReturnType<typeof readTrialReleaseReceipt>>>;
type ControllerRelease = { pool: Database; store: ObjectStore; scope: ControllerScope };

const retainDiskRelease = async (root: string, released: CommittedRelease) => {
  const disk = await optionalControllerFact(join(root, 'disk-released.json'), sandboxProofSchema);
  if (!disk) {
    await saveControllerFact(join(root, 'disk-released.json'), released.proof);
    return;
  }
  if (!releaseProves(disk, released.sandbox, released.acknowledgementSha256)) {
    throw new InvariantError('Retained disk release differs from its committed identity.');
  }
};

const retainReleaseReceipt = async (
  root: string,
  scope: ControllerScope,
  released: CommittedRelease,
) => {
  const previous = await optionalControllerFact(
    join(root, 'capture-released.json'),
    controllerReleaseReceiptSchema,
  );
  if (!previous) {
    await saveControllerFact(join(root, 'capture-released.json'), {
      scope,
      proof: released.proof,
      status: released.status,
    });
    return;
  }
  if (
    canonicalJson(toJsonValue(previous.scope)).hash !== canonicalJson(toJsonValue(scope)).hash ||
    canonicalJson(toJsonValue(previous.proof)).hash !==
      canonicalJson(toJsonValue(released.proof)).hash
  ) {
    throw new InvariantError('Retained release receipt differs from its committed proof.');
  }
};

const deleteCaptureStaging = async (
  config: ExecutionControllerConfig,
  store: ObjectStore,
  capture: CommittedRelease['capture'],
) => {
  if (!capture.release_receipt_pending || config.CONTROLLER_TRIAL_STAGING_CLEANUP !== '1') {
    return;
  }
  if (capture.active || !capture.manifest || !capture.sha256) {
    throw new InvariantError('Staging cleanup requires a closed, acknowledged capture.');
  }
  const staging = `${trialCapturePrefix(capture.manifest)}/staging/${trialCaptureStaging(capture.manifest, capture.sha256)}`;
  for (const { index } of capture.completed) {
    const file = capture.manifest.files[index];
    if (!file) {
      throw new InvariantError('Staging cleanup requires a file of the sealed manifest.');
    }
    await store.deleteStaging({ bucket: config.S3_BUCKET, key: `${staging}/${file.sha256}` });
  }
};

/** Rebuild only the acknowledgement of an already committed release. */
export const resumeControllerRelease = async (
  config: ExecutionControllerConfig,
  release: ControllerRelease,
  signal: AbortSignal = new AbortController().signal,
) => {
  const { pool, store, scope } = release;
  const released = await readTrialReleaseReceipt(pool, scope);
  if (!released) {
    return null;
  }
  const root = controllerAttemptDirectory(config, scope);
  await mkdir(root, { recursive: true, mode: 0o750 });
  await retainDiskRelease(root, released);
  await retainReleaseReceipt(root, scope, released);
  // The release is committed, so no later capture needs these for redaction.
  await removeDeliveredCredentials(root);
  const { capture } = released;
  await deleteCaptureStaging(config, store, capture);
  // The judge is enqueued only by the acknowledgement below; a declaring trial
  // settles its final observation first, after the committed whole-pod stop.
  if (capture.release_receipt_pending) {
    await observeAfterRelease(config, pool, { scope, released, directory: root, signal });
  }
  await acknowledgeTrialReleaseReceipt(pool, scope);
  if (released.capture.release_receipt_pending) {
    released.capture.release_receipt_pending = false;
  }
  return { capture: released.capture, status: released.status };
};

const releaseWorkspaceDisk = async (
  config: ExecutionControllerConfig,
  pool: Database,
  scope: ControllerScope,
) => {
  const root = controllerAttemptDirectory(config, scope);
  // This fresh transaction, not a local upload reply, is the deletion authority.
  const acknowledged = await readAcknowledgedTrialCapture(pool, scope);
  const launch = await readControllerFact(
    join(root, 'launch-intent.json'),
    controllerLaunchFactSchema,
  );
  if (
    canonicalJson(toJsonValue(launch.scope)).hash !== canonicalJson(toJsonValue(scope)).hash ||
    !acknowledged.capture.sha256
  ) {
    throw new InvariantError('Workspace release lacks its original capture authority.');
  }
  const proof = await sandbox.release(config, launch.operation, {
    sandbox: acknowledged.sandbox,
    acknowledgementSha256: acknowledged.capture.sha256,
  });
  const previous = await optionalControllerFact(
    join(root, 'disk-released.json'),
    sandboxProofSchema,
  );
  if (!previous) {
    await saveControllerFact(join(root, 'disk-released.json'), proof);
  } else if (!releaseProves(previous, acknowledged.sandbox, acknowledged.capture.sha256)) {
    throw new InvariantError('Workspace release identity changed.');
  }
  return proof;
};

export const releaseControllerCapture = async (
  config: ExecutionControllerConfig,
  release: ControllerRelease,
  signal: AbortSignal = new AbortController().signal,
) => {
  const { pool, scope } = release;
  const proof = await releaseWorkspaceDisk(config, pool, scope);
  try {
    await releaseCapturedTrial(pool, scope, proof);
  } catch (error) {
    const released = await resumeControllerRelease(config, release, signal);
    if (!released) {
      throw error;
    }
    return released;
  }
  const released = await resumeControllerRelease(config, release, signal);
  if (!released) {
    throw new InvariantError('Release acknowledgement was not committed.');
  }
  return released;
};
