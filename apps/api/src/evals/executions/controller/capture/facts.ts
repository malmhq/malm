import { posix } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { parseJson } from '@malm/contracts';
import type { z } from 'zod';
import {
  reviewEvidenceManifestSchema,
  trialRecordSchema,
  type controllerTrialCheckpointSchema,
} from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import { currentPrices } from '../../../facts/live-prices.ts';
import { trialFacts } from '../../../facts/trial-facts.ts';
import { trialCapturePrefix } from './verify.ts';

type Manifest = z.infer<typeof controllerTrialCheckpointSchema>;

/** The most evidence packaging retains for one file. */
const maxBytes = 64 * 1024 ** 2;

const parsed = (body: Buffer): unknown => {
  try {
    return parseJson(body.toString('utf8'));
  } catch {
    return undefined;
  }
};

/** Reads the facts from the verified capture, so no client ever supplies them. */
export const readTrialFacts = async ({
  store,
  bucket,
  manifest,
  signal,
  prices = currentPrices,
}: {
  store: ObjectStore;
  bucket: string;
  manifest: Manifest;
  signal: AbortSignal;
  prices?: typeof currentPrices;
}) => {
  // A missing, oversized or malformed file is unknown; only a storage error fails, to be retried.
  const read = async (path: string) => {
    const file = manifest.files.find((item) => item.path === path);
    if (!file || file.bytes > maxBytes) {
      return undefined;
    }
    const key = `${trialCapturePrefix(manifest)}/objects/${file.sha256}`;
    return parsed(await buffer(await store.readVerified({ bucket, ...file, key }, signal)));
  };
  /** The task trajectory in the attempt's evidence snapshot, or undefined without one. */
  const taskTrajectory = async () => {
    const path = manifest.files.find((file) => file.path.endsWith('/evidence/manifest.json'))?.path;
    const evidence = path ? reviewEvidenceManifestSchema.safeParse(await read(path)).data : null;
    const source = evidence?.sources.find(
      (item) =>
        item.status === 'available' &&
        item.role === 'trajectory' &&
        item.format === 'json' &&
        item.original.path.endsWith('/steps/task/agent/trajectory.json'),
    );
    return path && source?.status === 'available'
      ? read(posix.join(posix.dirname(path), source.path))
      : undefined;
  };
  const attempt = manifest.attempts[0];
  const record = attempt ? trialRecordSchema.safeParse(await read(attempt.record)).data : null;
  const trajectory = await taskTrajectory();
  return trialFacts(trajectory, record ?? {}, trajectory ? await prices() : undefined);
};
