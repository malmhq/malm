import { EvaluationError } from '../../../../execution/errors.ts';
import { resultsErrors } from '../../../errors.ts';
import { basename, join } from 'node:path';
import { parseJson, sha256 } from '@malm/contracts';
import type { z } from 'zod';
import {
  automaticJudgmentStateSchema,
  checkpointRecoveryEnvelopeSchema,
  evaluationTraceArtifactSchema,
  judgeEvidenceManifestSchema,
} from '@malm/eval-contracts';
import { harborTrajectorySchema } from '../../../../evidence/harbor/schemas/trajectory.schema.ts';
import { credentialFile } from '../../../../evidence/review/package-evidence.ts';
import { toEvaluationTraceArtifact } from '../../../artifacts/evaluation/evaluation-trace.ts';
import { readParsed } from './source-files.ts';
import type { Collected, NativeRecords, TrialSource } from './types.ts';

type Trace = z.infer<typeof evaluationTraceArtifactSchema>;
type Manifest = z.infer<typeof judgeEvidenceManifestSchema>;

const readRecoveryTrace = async (
  source: TrialSource,
  { trial }: NativeRecords,
): Promise<Trace | undefined> => {
  if (!source.attempt.recovery.envelope) {
    return undefined;
  }
  const envelope = await readParsed(
    source.read,
    source.attempt.recovery.envelope,
    checkpointRecoveryEnvelopeSchema,
  );
  if (
    envelope.execution_id !== trial.execution_id ||
    envelope.trial_id !== trial.trial_id ||
    envelope.attempt !== trial.attempt
  ) {
    throw new EvaluationError(resultsErrors.recoveryTraceOtherAttempt());
  }
  if (envelope.trace?.kind !== 'public_trace') {
    return undefined;
  }
  return readParsed(source.read, envelope.trace.file.path, evaluationTraceArtifactSchema);
};

const traceFromTrajectory = (body: Buffer, { execution, trial }: NativeRecords) => {
  const trajectory = harborTrajectorySchema.safeParse(parseJson(body.toString('utf8')));
  if (!trajectory.success) {
    return undefined;
  }
  return toEvaluationTraceArtifact(trajectory.data, {
    generatedAt: execution.created_at,
    evaluationId: execution.evaluation_id,
    executionId: trial.execution_id,
    trialId: trial.trial_id,
    attempt: trial.attempt,
    scenarioId: trial.scenario_id,
    complete: true,
  });
};

const readSnapshotSource = async (
  source: TrialSource,
  entry: Manifest['sources'][number],
  scope: { snapshotPath: string; records: NativeRecords; collected: Collected },
): Promise<Trace | undefined> => {
  const { trial } = scope.records;
  if (entry.status !== 'available') {
    scope.collected.omissions.push(trial.trial_id + ': ' + entry.reason);
    return undefined;
  }
  const body = await source.read(join(scope.snapshotPath, entry.path));
  if (sha256(body) !== entry.sha256 || body.length !== entry.bytes) {
    throw new EvaluationError(resultsErrors.frozenSourceChanged());
  }
  if (entry.role === 'trajectory') {
    return traceFromTrajectory(body, scope.records);
  }
  if (
    ['artifact', 'preparation', 'task'].includes(entry.role) &&
    entry.format !== 'binary' &&
    !credentialFile.test(basename(entry.original.path))
  ) {
    scope.collected.documents.push({
      trial_id: trial.trial_id,
      path: entry.original.path,
      text: body.toString('utf8'),
      sha256: entry.sha256,
    });
  }
  return undefined;
};

const readManifest = async (
  source: TrialSource,
  snapshot: { path: string; sha256: string },
  { trial }: NativeRecords,
): Promise<Manifest> => {
  const manifestBody = await source.read(join(snapshot.path, 'manifest.json'));
  if (sha256(manifestBody) !== snapshot.sha256) {
    throw new EvaluationError(resultsErrors.frozenManifestChanged());
  }
  const manifest = judgeEvidenceManifestSchema.parse(parseJson(manifestBody.toString('utf8')));
  if (manifest.execution_id !== trial.execution_id || manifest.trial_id !== trial.trial_id) {
    throw new EvaluationError(resultsErrors.inventoryOtherSource());
  }
  return manifest;
};

const readFrozenSnapshot = async (
  source: TrialSource,
  snapshot: { path: string; sha256: string },
  scope: { records: NativeRecords; collected: Collected },
): Promise<Trace | undefined> => {
  const manifest = await readManifest(source, snapshot, scope.records);
  const id = scope.records.trial.trial_id;
  scope.collected.omissions.push(...manifest.limitations.map((text) => id + ': ' + text));
  let trace: Trace | undefined;
  for (const entry of manifest.sources) {
    const found = await readSnapshotSource(source, entry, {
      snapshotPath: snapshot.path,
      ...scope,
    });
    trace = found ?? trace;
  }
  return trace;
};

const readFrozenEvidence = async (
  source: TrialSource,
  scope: { records: NativeRecords; collected: Collected },
): Promise<Trace | undefined> => {
  if (!source.attempt.judge_state) {
    return undefined;
  }
  const { trial } = scope.records;
  const state = await readParsed(
    source.read,
    source.attempt.judge_state.path,
    automaticJudgmentStateSchema,
  );
  if (
    state.execution_id !== trial.execution_id ||
    state.trial_id !== trial.trial_id ||
    state.task_execution_id !== trial.harbor_trial_id
  ) {
    throw new EvaluationError(resultsErrors.frozenEvidenceOtherExecution());
  }
  return state.snapshot ? readFrozenSnapshot(source, state.snapshot, scope) : undefined;
};

/** The trace of the exact source attempt, preferring the frozen review evidence over the recovery envelope. */
export const readAttemptTrace = async (
  source: TrialSource,
  scope: { records: NativeRecords; collected: Collected },
): Promise<Trace | undefined> => {
  const recovered = await readRecoveryTrace(source, scope.records);
  const trace = (await readFrozenEvidence(source, scope)) ?? recovered;
  const { trial } = scope.records;
  if (
    trace &&
    (trace.execution_id !== trial.execution_id ||
      trace.trial_id !== trial.trial_id ||
      trace.attempt !== trial.attempt ||
      trace.scenario_id !== trial.scenario_id)
  ) {
    throw new EvaluationError(resultsErrors.traceDiffersFromSource());
  }
  return trace;
};
