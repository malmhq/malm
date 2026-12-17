import { dirname } from 'node:path';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import { controllerTrialCheckpointSchema } from '@malm/eval-contracts';
import { durableDirectory } from '../journal.ts';
import {
  CaptureError,
  rawDiagnosticPolicySchema,
  trialCheckpointIncomplete,
} from './capture.schema.ts';
import type { TrialCollection } from './capture.schema.ts';
import { errorCode } from '@malm/os-compat';
import type { z } from 'zod';
import { digest, publishSpool, reader } from './files.ts';
import { inventory } from './inventory.ts';
import { captureAttempt } from './attempt.ts';
import type { CaptureContext, CapturePhase } from './attempt.ts';
import { captureExecution } from './execution-record.ts';
import { captureResultRevision } from './result-revision.ts';
import { captureScope } from './scope.ts';

type Checkpoint = z.infer<typeof controllerTrialCheckpointSchema>;
type Progress = { phase: CapturePhase; source?: Awaited<ReturnType<typeof reader>> };

/** Seals the manifest and publishes the spool under a fresh name; an existing spool is kept. */
const publish = async <T extends Checkpoint>(
  context: CaptureContext,
  schema: z.ZodType<T>,
  attempts: Awaited<ReturnType<typeof captureAttempt>>[],
) => {
  const { request, identity } = context.scope;
  const { execution, rawDiagnostics, ephemeral } = context.captured;
  const { files } = context;
  const manifest = schema.parse({
    ...identity,
    ...(execution.redaction_sha256 !== undefined && rawDiagnostics
      ? {
          redaction_checked: true,
          ephemeral_redaction_sha256: [...new Set(execution.redaction_sha256)]
            .filter((hash) => ephemeral.has(hash))
            .sort(),
        }
      : {}),
    attempts,
    files: [...files.files]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, body]) => ({ path, bytes: body.length, sha256: digest(body) })),
  });
  const serialized = Buffer.from(canonicalJson(toJsonValue(manifest)).bytes);
  if (serialized.length > 262144) {
    throw trialCheckpointIncomplete();
  }
  await durableDirectory(dirname(request.spool_directory), dirname(request.spool_directory));
  await publishSpool(request.spool_directory, files.files, serialized);
  return {
    directory: request.spool_directory,
    manifest,
    sha256: digest(serialized),
    raw_diagnostics: rawDiagnosticPolicySchema.parse(
      rawDiagnostics ? 'included_when_available' : 'omitted_missing_redaction_values',
    ),
  };
};

const collectSteps = async <T extends Checkpoint>(
  input: TrialCollection,
  schema: z.ZodType<T>,
  progress: Progress,
) => {
  const scope = captureScope(input);
  progress.phase = 'execution';
  progress.source = await reader(scope.request.directory, scope.request.secrets);
  const files = inventory(progress.source);
  const captured = await captureExecution(scope, files);
  progress.phase = 'result';
  const result = await captureResultRevision(scope, files);
  const context: CaptureContext = { scope, files, captured, result, progress };
  const attempts = [];
  for (const selected of scope.request.selected_trials) {
    attempts.push(await captureAttempt(context, selected));
  }
  progress.phase = 'publish';
  return publish(context, schema, attempts);
};

const collectNativeCheckpoint = async <T extends Checkpoint>(
  input: TrialCollection,
  schema: z.ZodType<T>,
) => {
  const progress: Progress = { phase: 'invocation' };
  try {
    return await collectSteps(input, schema, progress);
  } catch (error) {
    // Keep the underlying reason: the code and phase alone do not say what to fix. Only the error's
    // class or system code, never its message: a parse error echoes the evidence it read.
    const detail = error instanceof Error ? (errorCode(error) ?? error.name) : undefined;
    throw error instanceof CaptureError
      ? new CaptureError(error.code, progress.phase, error.reason)
      : new CaptureError('TRIAL_CHECKPOINT_INCOMPLETE', progress.phase, detail);
  } finally {
    await progress.source?.close();
  }
};

export const collectTrialCheckpoint = (input: TrialCollection) =>
  collectNativeCheckpoint(input, controllerTrialCheckpointSchema);
