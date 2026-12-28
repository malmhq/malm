import { measureControllerPhase } from '../telemetry.ts';
import { join } from 'node:path';
import type { Database } from '../../../../database/connection.ts';
import type { ObjectStore } from '@malm/object-storage';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import type { ControllerScope } from '@malm/eval-contracts';
import {
  planTrialCapture,
  reserveTrialCaptureFiles,
  finishTrialCaptureFiles,
  reserveTrialCaptureVerification,
  finishTrialCaptureVerification,
} from './plans.ts';
import { applyTrialCapture } from './plans-apply.ts';
import { readTrialFacts } from './facts.ts';
import { verifyTrialCapture, trialCapturePrefix, trialCaptureStaging } from './verify.ts';
import { copiesAtOnce, uploadCapturedFiles } from './transfers.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerLaunchFactSchema } from '../config.schema.ts';
import { controllerAttemptDirectory } from '../runtime.ts';
import { optionalControllerFact, readControllerFact, saveControllerFact } from '../state.ts';
import { controllerVerifiedCaptureSchema } from './capture.schema.ts';
import { collectControllerCapture } from './collect.ts';
import { readCaptureOutcome } from './outcome.ts';
import { withControllerAttempt } from '../ownership.ts';
import { holdTrialFinalization } from '../ownership-release.ts';

type ControllerCapture = { pool: Database; store: ObjectStore; scope: ControllerScope };
type CaptureAttempt = ControllerCapture & {
  config: ExecutionControllerConfig;
  signal: AbortSignal;
  root: string;
  captured: Awaited<ReturnType<typeof collectControllerCapture>>;
};

/** The runtime's recorded outcome for this attempt; true when the trial's result is unknown. */
const readOutcomeUnknown = async ({ config, pool, scope, root }: CaptureAttempt) => {
  const outcome = await readCaptureOutcome(config, pool, scope);
  const launch = await readControllerFact(
    join(root, 'launch-intent.json'),
    controllerLaunchFactSchema,
  );
  if (
    canonicalJson(toJsonValue(launch.scope)).hash !== canonicalJson(toJsonValue(scope)).hash ||
    canonicalJson(toJsonValue(outcome.scope)).hash !== canonicalJson(toJsonValue(scope)).hash
  ) {
    throw new InvariantError('Capture outcome belongs to another attempt.');
  }
  return outcome.result.status === 'unknown';
};

/** Upload and seal the captured files a group at a time, recording each group once it is sealed. */
const uploadCaptureFiles = async ({
  config,
  pool,
  store,
  scope,
  signal,
  captured,
}: CaptureAttempt) => {
  const hash = captured.sha256;
  const { manifest } = captured;
  const all = [...manifest.files.keys()];
  for (let start = 0; start < all.length; start += copiesAtOnce) {
    signal.throwIfAborted();
    const reserved = await reserveTrialCaptureFiles(pool, scope, {
      hash,
      indices: all.slice(start, start + copiesAtOnce),
    });
    if (!reserved) {
      continue;
    }
    const { files, indices, transfer } = reserved;
    const finish = (success: boolean) =>
      finishTrialCaptureFiles(pool, scope, { hash, indices, token: transfer.id, success });
    try {
      await uploadCapturedFiles({
        store,
        bucket: config.S3_BUCKET,
        transfer: {
          prefix: trialCapturePrefix(manifest),
          staging: trialCaptureStaging(manifest, hash),
          // The reservation above already charged this group.
          grant: () => Promise.resolve(),
        },
        directory: join(captured.directory, 'files'),
        files,
        signal,
      });
      await finish(true);
    } catch (error) {
      await finish(false);
      throw error;
    }
  }
};

const verifyCaptureOnce = async (attempt: CaptureAttempt) => {
  const { config, pool, store, scope, signal, root, captured } = attempt;
  const hash = captured.sha256;
  const reserved = await reserveTrialCaptureVerification(pool, scope, hash);
  if (!reserved) {
    return;
  }
  const { reference, outcome } = await measureControllerPhase(
    'verification',
    () =>
      verifyTrialCapture({
        store,
        bucket: config.S3_BUCKET,
        manifest: captured.manifest,
        work: reserved.work,
        hash,
        uploaded: reserved.state.completed,
        signal,
      }),
    scope,
  );
  await saveControllerFact(join(root, 'capture-verified.json'), {
    scope,
    sha256: hash,
    token: reserved.transfer.id,
    reference,
    outcome,
  });
  await finishTrialCaptureVerification(pool, scope, {
    hash,
    token: reserved.transfer.id,
    reference,
    outcome,
  });
};

const settleCaptureVerification = async (attempt: CaptureAttempt) => {
  const { pool, scope, root, captured } = attempt;
  const hash = captured.sha256;
  const saved = await optionalControllerFact(
    join(root, 'capture-verified.json'),
    controllerVerifiedCaptureSchema,
  );
  if (!saved) {
    await verifyCaptureOnce(attempt);
    return;
  }
  if (
    saved.sha256 !== hash ||
    canonicalJson(toJsonValue(saved.scope)).hash !== canonicalJson(toJsonValue(scope)).hash
  ) {
    throw new InvariantError('Retained capture verification belongs to another scope.');
  }
  await finishTrialCaptureVerification(pool, scope, {
    hash,
    token: saved.token,
    reference: saved.reference,
    outcome: saved.outcome,
  });
};

const acknowledgeCapture = async (root: string) => {
  const previous = await optionalControllerFact(
    join(root, 'capture-acknowledged.json'),
    controllerVerifiedCaptureSchema,
  );
  const verified = await readControllerFact(
    join(root, 'capture-verified.json'),
    controllerVerifiedCaptureSchema,
  );
  if (!previous) {
    await saveControllerFact(join(root, 'capture-acknowledged.json'), verified);
  } else if (
    canonicalJson(toJsonValue(previous)).hash !== canonicalJson(toJsonValue(verified)).hash
  ) {
    throw new InvariantError('Capture acknowledgement changed after publication.');
  }
};

/** One immutable capture; every storage operation is outside database transactions. */
export const captureControllerAttempt = async (
  config: ExecutionControllerConfig,
  capture: ControllerCapture,
  signal: AbortSignal,
) => {
  const { pool, scope } = capture;
  const root = controllerAttemptDirectory(config, scope);
  const captured = await measureControllerPhase(
    'collection',
    () => collectControllerCapture(config, capture, signal),
    scope,
  );
  const attempt: CaptureAttempt = { ...capture, config, signal, root, captured };
  const unknown = await readOutcomeUnknown(attempt);
  const hash = captured.sha256;
  const reserved = await withControllerAttempt(pool, scope, (_client, row) =>
    Promise.resolve(row.capture?.state === 'reserved'),
  );
  if (reserved) {
    await holdTrialFinalization(pool, scope, { uncertain: unknown });
  }
  await planTrialCapture(pool, scope, { manifest: captured.manifest });
  await measureControllerPhase('upload', () => uploadCaptureFiles(attempt), scope);
  await settleCaptureVerification(attempt);
  const facts = await readTrialFacts({
    store: capture.store,
    bucket: config.S3_BUCKET,
    manifest: captured.manifest,
    signal,
  });
  const applied = await applyTrialCapture(pool, scope, { hash, facts });
  await acknowledgeCapture(root);
  return applied;
};
