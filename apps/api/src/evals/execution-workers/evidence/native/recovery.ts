import type { z } from 'zod';
import { buffer } from 'node:stream/consumers';
import { isDeepStrictEqual } from 'node:util';
import { parseJson, resourceIdSchema } from '@malm/contracts';
import {
  checkpointAttemptStarted,
  checkpointRecoveryEnvelopeSchema,
  checkpointRecoveryMissing,
  checkpointNativeDiagnostic,
  checkpointRecoveryTrajectorySchema,
  checkpointPublicTraceUsable,
  checkpointFrozenTraceUsable,
  evaluationTraceArtifactSchema,
  reviewEvidenceManifestSchema,
  automaticReviewStateSchema,
  checkpointRecoveryTraceLimit,
  checkpointRecordedFailureSchema,
  checkpointRecordedFailureMatches,
} from '@malm/eval-contracts';
import type {
  checkpointFileSchema,
  workerCheckpointSchema,
  runRecordSchema,
  trialRecordSchema,
} from '@malm/eval-contracts';
import { readNativeFile, type NativeFiles } from './read.ts';
import { trialCheckpointIncomplete } from '../../../trial-checkpoint-errors.ts';

type Attempt = z.infer<typeof workerCheckpointSchema>['attempts'][number];
type Trial = z.infer<typeof trialRecordSchema>;
type Envelope = z.infer<typeof checkpointRecoveryEnvelopeSchema>;
type Trace = NonNullable<Envelope['trace']>;
type Reference = NonNullable<Envelope['recorded_failure']>;
type Recovery = { native: NativeFiles; trial: Trial };
export type NativeRecoveryCheck = {
  native: NativeFiles;
  execution: z.infer<typeof runRecordSchema>;
};

const invalidMinimum = () =>
  trialCheckpointIncomplete(
    'Started trial recovery evidence is missing or its completeness is inconsistent.',
  );

const reference = (manifest: NativeFiles['manifest'], path: string, hash: string) => {
  const file = manifest.files.find((file) => file.path === path);
  if (!file || file.sha256 !== hash) {
    throw invalidMinimum();
  }
  return file;
};

const publicTraceDiffers = (
  { native, trial }: Recovery,
  publicTrace: z.infer<typeof evaluationTraceArtifactSchema>,
) =>
  publicTrace.execution_id !== native.row.id ||
  publicTrace.evaluation_id !== native.row.evaluation_id ||
  publicTrace.trial_id !== trial.trial_id ||
  publicTrace.attempt !== trial.attempt ||
  publicTrace.scenario_id !== trial.scenario_id;

/** A long trial's trace is larger than the metadata `readJson` accepts, so it is streamed. */
const readTrace = async <T extends z.ZodType>(
  { store, bucket, prefix, signal }: NativeFiles,
  file: z.infer<typeof checkpointFileSchema>,
  schema: T,
) => {
  const key = `${prefix}/objects/${file.sha256}`;
  const body = await buffer(await store.readVerified({ bucket, ...file, key }, signal));
  return schema.parse(parseJson(body.toString('utf8')));
};

const verifyPublicTrace = async (
  recovery: Recovery,
  trace: Extract<Trace, { kind: 'public_trace' }>,
) => {
  const { native, trial } = recovery;
  const file = reference(native.manifest, trace.file.path, trace.file.sha256);
  if (
    !trace.file.path.startsWith('results/revisions/') ||
    !trace.file.path.endsWith(`/traces/${trial.trial_id}.json`)
  ) {
    throw invalidMinimum();
  }
  const publicTrace =
    file.bytes <= checkpointRecoveryTraceLimit
      ? await readTrace(native, file, evaluationTraceArtifactSchema)
      : null;
  if (publicTrace && publicTraceDiffers(recovery, publicTrace)) {
    throw invalidMinimum();
  }
  return publicTrace !== null && checkpointPublicTraceUsable(publicTrace);
};

const reviewManifestPathDiffers = (path: string, trial: Trial) => {
  const parts = path.split('/');
  return (
    parts.length !== 5 ||
    parts[0] !== 'judgments' ||
    parts[1] !== trial.trial_id ||
    !resourceIdSchema.safeParse(parts[2]).success ||
    parts[3] !== 'evidence' ||
    parts[4] !== 'manifest.json'
  );
};

const verifyReviewState = async (
  { native, trial }: Recovery,
  path: string,
  snapshot: { path: string; sha256: string },
) => {
  const state = await readNativeFile(native, path, automaticReviewStateSchema);
  if (
    state.execution_id !== native.row.id ||
    state.trial_id !== trial.trial_id ||
    state.task_execution_id !== trial.harbor_trial_id ||
    state.status === 'superseded' ||
    state.snapshot?.path !== snapshot.path ||
    state.snapshot.sha256 !== snapshot.sha256
  ) {
    throw invalidMinimum();
  }
};

const verifyFrozenTrace = async (
  recovery: Recovery,
  trace: Extract<Trace, { kind: 'frozen_trajectory' }>,
) => {
  const { native, trial } = recovery;
  reference(native.manifest, trace.manifest.path, trace.manifest.sha256);
  if (reviewManifestPathDiffers(trace.manifest.path, trial)) {
    throw invalidMinimum();
  }
  const snapshot = await readNativeFile(native, trace.manifest.path, reviewEvidenceManifestSchema);
  const directory = trace.manifest.path.slice(0, -'/manifest.json'.length);
  await verifyReviewState(
    recovery,
    `judgments/${trial.trial_id}/executions/${trial.harbor_trial_id ?? 'not-started'}/state.json`,
    { path: directory, sha256: trace.manifest.sha256 },
  );
  const file = reference(native.manifest, trace.file.path, trace.file.sha256);
  if (
    snapshot.execution_id !== native.row.id ||
    snapshot.trial_id !== trial.trial_id ||
    !snapshot.sources.some(
      (source) =>
        source.status === 'available' &&
        source.role === 'trajectory' &&
        source.format === 'json' &&
        `${directory}/${source.path}` === file.path &&
        source.sha256 === file.sha256 &&
        source.bytes === file.bytes,
    )
  ) {
    throw invalidMinimum();
  }
  return (
    file.bytes <= checkpointRecoveryTraceLimit &&
    checkpointFrozenTraceUsable(await readTrace(native, file, checkpointRecoveryTrajectorySchema))
  );
};

const verifyRecordedFailure = async ({ native, trial }: Recovery, recordedFailure: Reference) => {
  if (
    recordedFailure.path !==
    `trials/${trial.trial_id}/attempts/${String(trial.attempt)}/recorded-failure.json`
  ) {
    throw invalidMinimum();
  }
  reference(native.manifest, recordedFailure.path, recordedFailure.sha256);
  const failure = await readNativeFile(
    native,
    recordedFailure.path,
    checkpointRecordedFailureSchema,
  );
  if (!checkpointRecordedFailureMatches(trial, failure)) {
    throw invalidMinimum();
  }
};

const verifyRecoveryEvidence = async (
  recovery: Recovery,
  trace: Envelope['trace'],
  recordedFailure: Envelope['recorded_failure'],
) => {
  let usable = false;
  if (trace?.kind === 'public_trace') {
    usable = await verifyPublicTrace(recovery, trace);
  } else if (trace) {
    usable = await verifyFrozenTrace(recovery, trace);
  }
  if (recordedFailure) {
    // It stands in for a trace, so it never comes with a usable one.
    if (usable) {
      throw invalidMinimum();
    }
    await verifyRecordedFailure(recovery, recordedFailure);
    usable = true;
  }
  return usable;
};

const verifyEnvelopeScope = (
  { native, execution }: NativeRecoveryCheck,
  { attempt, trial }: { attempt: Attempt; trial: Trial },
  scope: Omit<Envelope, 'trace' | 'recorded_failure' | 'missing'>,
) => {
  const { row, manifest } = native;
  if (
    !isDeepStrictEqual(scope, {
      schema_version: 1,
      execution_id: row.id,
      trial_id: trial.trial_id,
      attempt: trial.attempt,
      harbor_trial_id: trial.harbor_trial_id ?? null,
      execution_sha256: manifest.files.find((file) => file.path === 'execution.json')?.sha256,
      record_sha256: manifest.files.find((file) => file.path === attempt.record)?.sha256,
      native_status: trial.status,
      finished_at: trial.finished_at ?? null,
      diagnostic: checkpointNativeDiagnostic(execution),
    })
  ) {
    throw invalidMinimum();
  }
};

const recoveryMissingDiffers = (
  attempt: Attempt,
  missing: Envelope['missing'],
  expectedMissing: Envelope['missing'],
) =>
  !isDeepStrictEqual(missing, expectedMissing) ||
  !isDeepStrictEqual(attempt.recovery.missing, expectedMissing) ||
  attempt.recovery.status !== (expectedMissing.length ? 'incomplete' : 'complete');

export const verifyRecovery = async (
  check: NativeRecoveryCheck,
  attempt: Attempt,
  trial: Trial,
) => {
  if (!checkpointAttemptStarted(trial)) {
    if (attempt.recovery.status !== 'not_started') {
      throw invalidMinimum();
    }
    return;
  }
  if (attempt.recovery.status === 'not_started' || !attempt.recovery.envelope) {
    throw invalidMinimum();
  }
  const { native } = check;
  const envelope = await readNativeFile(
    native,
    attempt.recovery.envelope,
    checkpointRecoveryEnvelopeSchema,
  );
  const { trace, recorded_failure: recordedFailure, missing, ...scope } = envelope;
  verifyEnvelopeScope(check, { attempt, trial }, scope);
  const usable = await verifyRecoveryEvidence({ native, trial }, trace, recordedFailure);
  if (recoveryMissingDiffers(attempt, missing, checkpointRecoveryMissing(trial, usable))) {
    throw invalidMinimum();
  }
};
