import { join } from 'node:path';
import type { z } from 'zod';
import {
  analysisArtifactLimits,
  analysisTrialsSchema,
  checkpointFileSchema,
  trialForId,
} from '@malm/eval-contracts';
import { freezeAnalysisInput, reserveAnalysisPublication } from '../controller.ts';
import { stageAnalysisInputs } from './inputs.ts';
import { analysisIntentSchema, analysisPreparedSchema } from './controller.schema.ts';
import { runtimeRecord } from './runtime.ts';
import { currentAnalysis, type AnalysisJob, type ObservedAnalysis } from './job.ts';
import {
  optionalControllerFact,
  readControllerFact,
  saveControllerFact,
} from '../../executions/controller/state.ts';
import { runBoundedChild } from '../../executions/controller/runtime/child.ts';
import { controllerHostProof } from '../../executions/controller/runtime/host-proof.ts';
import { ApiError, InvariantError } from '@malm/contracts';

type AnalysisIntent = z.infer<typeof analysisIntentSchema>;

const assertOriginalInput = (job: AnalysisJob, frozen: AnalysisIntent) => {
  if (
    frozen.artifact_sha256 !== job.row.artifact_sha256 ||
    frozen.invocation.directory !== job.directory ||
    frozen.invocation.analysis_id !== job.row.id ||
    frozen.invocation.source_sha256 !== job.identity.sha256 ||
    frozen.invocation.settings_sha256 !== job.row.settings_sha256
  ) {
    throw new InvariantError('Analysis frozen input differs from its original allocation.');
  }
};

/** Stage and freeze the input once per run. */
const frozenAnalysisInput = async (job: AnalysisJob, observed: ObservedAnalysis) => {
  const path = join(job.root, 'input.json');
  let frozen = await optionalControllerFact(path, analysisIntentSchema);
  if (!frozen) {
    const invocation = await stageAnalysisInputs({
      pool: job.pool,
      store: job.store,
      bucket: job.config.S3_BUCKET,
      row: observed,
      directory: job.directory,
      signal: job.prepareSignal,
    });
    frozen = { invocation, artifact_sha256: job.row.artifact_sha256 };
    await saveControllerFact(path, frozen);
  }
  assertOriginalInput(job, frozen);
  return frozen;
};

/** Run the preparation child, reserve the publication allowance and freeze the input digest. */
const prepareAnalysisInput = async (job: AnalysisJob, frozen: AnalysisIntent) => {
  const child = await runBoundedChild(
    job.runtime,
    {
      unit: job.unit,
      directory: job.directory,
      entry: 'controller-analysis-prepare.js',
      invocation: frozen.invocation,
      local: true as const,
    },
    job.prepareSignal,
  );
  controllerHostProof(job.config, { mode: job.sandboxMode, unit: job.unit });
  if (child.stderr.includes('"ANALYSIS_EVIDENCE_TOO_LARGE"')) {
    throw new ApiError({
      status: 409,
      code: 'ANALYSIS_SELECTION_TOO_LARGE',
      message:
        'The trials left more evidence than the analyst can read: at most about 500 files, 32 MiB in one file and 128 MiB in total, and each text file left in a trial workspace counts. No model was launched and no grades changed. Delete virtual environments and installed packages at the end of each task, or create them outside the workspace, then run the evaluation again.',
    });
  }
  const prepared = await runtimeRecord(job.directory, 'prepared.json', analysisPreparedSchema);
  const first = (await readControllerFact(join(job.directory, 'trials.json'), analysisTrialsSchema))
    .trials[0];
  const anchor =
    first && trialForId(job.row.execution_id, job.row.source.config, first.entry.trial_id);
  if (!prepared || !first || !anchor) {
    throw new InvariantError('Analysis input preparation failed; no model was launched.');
  }
  const outputBytes = Math.min(
    analysisArtifactLimits.bytes,
    prepared.evidence_bytes +
      2 * (checkpointFileSchema.shape.bytes.maxValue ?? analysisArtifactLimits.bytes),
  );
  // Staging and sealing cost five transfers per file, plus one verification pass.
  await reserveAnalysisPublication(job.pool, job.scope, {
    bytes: 6 * outputBytes + 3 * analysisArtifactLimits.metadata,
    operations: 6 * (prepared.evidence_files + 2) + 3,
  });
  await freezeAnalysisInput(job.pool, job.scope, {
    hash: prepared.input_sha256,
    anchor: { ...anchor, attempt: first.entry.attempt },
  });
  return currentAnalysis(job);
};

/** Freeze and prepare the input once, then return the anchor every later step uses. */
export const prepareAnalysis = async (job: AnalysisJob, observed: ObservedAnalysis) => {
  const frozen = await frozenAnalysisInput(job, observed);
  const current = observed.input_sha256 ? observed : await prepareAnalysisInput(job, frozen);
  if (!current.anchor || !current.input_sha256) {
    throw new InvariantError('Analysis has no frozen source anchor.');
  }
  return { observed: current, anchor: current.anchor, inputSha256: current.input_sha256, frozen };
};

export type PreparedAnalysis = Awaited<ReturnType<typeof prepareAnalysis>>;
