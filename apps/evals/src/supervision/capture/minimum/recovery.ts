import { parseJson } from '@malm/contracts';
import {
  checkpointAttemptStarted,
  checkpointRecoveryEnvelopeSchema,
  checkpointRecoverySchema,
  checkpointRecoveryMissing,
  checkpointNativeDiagnostic,
  evaluationTraceArtifactSchema,
  checkpointRecoveryTrajectorySchema,
  checkpointPublicTraceUsable,
  checkpointFrozenTraceUsable,
  reviewEvidenceManifestSchema,
  checkpointRecoveryJsonLimit,
  checkpointRecordedFailureSchema,
  checkpointRecordedFailureMatches,
  type TrialRecord,
  type EvalExecutionRecord,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import type { inventory } from '../inventory.ts';
import { digest } from '../files.ts';
import { EvaluationError } from '../../../execution/errors.ts';
import { supervisionErrors } from '../../errors.ts';

type Envelope = z.infer<typeof checkpointRecoveryEnvelopeSchema>;
type Files = ReturnType<typeof inventory>;

const assertTraceMatches = (
  publicTrace: z.infer<typeof evaluationTraceArtifactSchema>,
  execution: EvalExecutionRecord,
  trial: TrialRecord,
) => {
  if (
    publicTrace.execution_id !== execution.execution_id ||
    publicTrace.evaluation_id !== execution.evaluation_id ||
    publicTrace.trial_id !== trial.trial_id ||
    publicTrace.attempt !== trial.attempt ||
    publicTrace.scenario_id !== trial.scenario_id
  ) {
    throw new EvaluationError(supervisionErrors.recoveryTraceMismatch());
  }
};

const findPublicTrace = (files: Files, execution: EvalExecutionRecord, trial: TrialRecord) => {
  let trace: Envelope['trace'] = null;
  let usable = false;
  for (const [path, body] of files.files) {
    if (
      !path.startsWith('results/revisions/') ||
      !path.endsWith(`/traces/${trial.trial_id}.json`)
    ) {
      continue;
    }
    if (body.length > checkpointRecoveryJsonLimit) {
      continue;
    }
    const publicTrace = evaluationTraceArtifactSchema.parse(parseJson(body.toString('utf8')));
    assertTraceMatches(publicTrace, execution, trial);
    trace = { kind: 'public_trace', file: { path, sha256: digest(body) } };
    usable = checkpointPublicTraceUsable(publicTrace);
  }
  return { trace, usable };
};

const findFrozenTrajectory = async (
  files: Files,
  manifest: { path: string; body: Buffer },
): Promise<Envelope['trace']> => {
  const snapshot = reviewEvidenceManifestSchema.parse(parseJson(manifest.body.toString('utf8')));
  for (const source of snapshot.sources) {
    if (source.status !== 'available' || source.role !== 'trajectory') {
      continue;
    }
    const sourcePath = `${manifest.path.slice(0, -'manifest.json'.length)}${source.path}`;
    const trajectoryBody = await files.required(sourcePath, source.sha256);
    if (trajectoryBody.length > checkpointRecoveryJsonLimit) {
      continue;
    }
    const parsed = checkpointRecoveryTrajectorySchema.safeParse(
      parseJson(trajectoryBody.toString('utf8')),
    );
    if (parsed.success && checkpointFrozenTraceUsable(parsed.data)) {
      return {
        kind: 'frozen_trajectory',
        file: { path: sourcePath, sha256: source.sha256 },
        manifest: { path: manifest.path, sha256: digest(manifest.body) },
      };
    }
  }
  return null;
};

const findFrozenTrace = async (files: Files, trial: TrialRecord) => {
  for (const [path, body] of files.files) {
    if (
      path.startsWith(`judgments/${trial.trial_id}/`) &&
      path.endsWith('/evidence/manifest.json')
    ) {
      const trace = await findFrozenTrajectory(files, { path, body });
      if (trace) {
        return trace;
      }
    }
  }
  return null;
};

const retainRecordedFailure = async (files: Files, trial: TrialRecord, record: string) => {
  if (!['failed', 'cancelled'].includes(trial.status)) {
    return undefined;
  }
  const source = await files.source.read(
    record.replace(
      /trial\.json$/u,
      `evidence/harbor/${trial.trial_id}__a${String(trial.attempt)}/result.json`,
    ),
    true,
  );
  const failure =
    source && checkpointRecordedFailureSchema.safeParse(parseJson(source.toString('utf8')));
  if (failure && failure.success && checkpointRecordedFailureMatches(trial, failure.data)) {
    const path = record.replace(/trial\.json$/u, 'recorded-failure.json');
    const body = Buffer.from(JSON.stringify(failure.data));
    files.generated(path, body);
    return { path, sha256: digest(body) };
  }
  return undefined;
};

const nativeAttemptFields = (trial: TrialRecord) => ({
  trial_id: trial.trial_id,
  attempt: trial.attempt,
  harbor_trial_id: trial.harbor_trial_id ?? null,
  native_status: trial.status,
  finished_at: trial.finished_at ?? null,
});

const resolveTrace = async (files: Files, execution: EvalExecutionRecord, trial: TrialRecord) => {
  const publicTrace = findPublicTrace(files, execution, trial);
  if (publicTrace.usable) {
    return publicTrace;
  }
  const frozen = await findFrozenTrace(files, trial);
  return frozen ? { trace: frozen, usable: true } : publicTrace;
};

export const retainRecoveryMinimum = async (
  files: Files,
  execution: EvalExecutionRecord,
  trial: TrialRecord,
) => {
  if (!checkpointAttemptStarted(trial)) {
    return checkpointRecoverySchema.parse({ status: 'not_started', envelope: null, missing: [] });
  }
  const resolved = await resolveTrace(files, execution, trial);
  const record = `trials/${trial.trial_id}/attempts/${String(trial.attempt)}/trial.json`;
  const recordedFailure = resolved.usable
    ? undefined
    : await retainRecordedFailure(files, trial, record);
  const trace = recordedFailure ? null : resolved.trace;
  const missing = checkpointRecoveryMissing(trial, resolved.usable || Boolean(recordedFailure));
  const envelope = checkpointRecoveryEnvelopeSchema.parse({
    schema_version: 1,
    execution_id: execution.execution_id,
    ...nativeAttemptFields(trial),
    execution_sha256: digest(await files.required('execution.json')),
    record_sha256: digest(await files.required(record)),
    diagnostic: checkpointNativeDiagnostic(execution),
    trace,
    ...(recordedFailure ? { recorded_failure: recordedFailure } : {}),
    missing,
  });
  const path = record.replace(/trial\.json$/u, 'recovery.json');
  files.generated(path, Buffer.from(JSON.stringify(envelope)));
  return checkpointRecoverySchema.parse({
    status: missing.length ? 'incomplete' : 'complete',
    envelope: path,
    missing,
  });
};
