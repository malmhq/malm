import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';
import { analysisCheckpointSchema, savedAnalysisSchema } from '@malm/eval-contracts';
import { finishAnalysis, grantAnalysisTransfer } from '../controller.ts';
import { analysisFailureMessage } from '../selection.ts';
import { analysisPrefix } from '../artifacts.ts';
import { publishAnalysisOutput } from './output.ts';
import type { AnalystResult } from './launch.ts';
import { currentAnalysis, type AnalysisJob, type ObservedAnalysis } from './job.ts';
import { InvariantError, parseJson } from '@malm/contracts';
import { controllerLogger } from '../../../observability/logger.ts';

type AnalysisManifest = z.infer<typeof analysisCheckpointSchema>;

/** Settle a row that ends without running its analyst. */
export const settleUnstartedAnalysis = (
  job: AnalysisJob,
  settlement: { status: 'cancelled' | 'error'; message: string },
) => finishAnalysis(job.pool, job.scope, settlement);

const outputDirectoryOwned = (directory: string, output: string) =>
  output === join(directory, 'output');

const manifestMatchesGrant = (
  job: AnalysisJob,
  observed: ObservedAnalysis,
  manifest: AnalysisManifest,
) =>
  manifest.org_id === job.row.org_id &&
  manifest.evaluation_id === job.row.evaluation_id &&
  manifest.execution_id === job.row.execution_id &&
  manifest.analysis_id === job.row.id &&
  manifest.source_request_id === job.identity.request_id &&
  manifest.source_sha256 === job.identity.sha256 &&
  manifest.settings_sha256 === job.row.settings_sha256 &&
  manifest.input_sha256 === observed.input_sha256;

/** Verify and publish the analyst's output, then settle the row. */
export const publishAnalysis = async (job: AnalysisJob, output: AnalystResult) => {
  const observed = await currentAnalysis(job);
  const manifest = analysisCheckpointSchema.parse(output.manifest);
  if (
    !outputDirectoryOwned(job.directory, output.directory) ||
    !manifestMatchesGrant(job, observed, manifest)
  ) {
    throw new InvariantError(
      'Analysis output differs from the granted input and source identities.',
    );
  }
  const ref = await publishAnalysisOutput({
    store: job.store,
    bucket: job.config.S3_BUCKET,
    prefix: analysisPrefix(job.row, job.row.id),
    output: { directory: output.directory, manifest },
    grant: (bytes, operations) =>
      grantAnalysisTransfer(job.pool, job.scope, { bytes, operations, publication: true }),
    signal: job.signal,
  });
  // The analyst saved why it ended in error; keep that cause on the row. The log stays free of it.
  const { message } = savedAnalysisSchema.parse(
    parseJson(await readFile(join(output.directory, 'analysis.json'), 'utf8')),
  );
  const status = observed.cancel_requested_at ? 'cancelled' : manifest.status;
  if (status === 'error') {
    controllerLogger.error({
      event: 'controller_analysis',
      state: 'failed',
      code: 'ANALYSIS_FAILED',
      hint: 'Read the analysis message on the execution status; private diagnostics hold the analyst log.',
      analysis_id: job.row.id,
      execution_id: job.row.execution_id,
      organization_id: job.row.org_id,
    });
  }
  await finishAnalysis(job.pool, job.scope, {
    status,
    output: ref,
    ...(message ? { message } : {}),
  });
  return status;
};

/**
 * A shutdown is not an analysis failure: leave the claimed row for the next start, which reruns
 * it. Any other failure ends the row with its cause; the analyst is never replayed on its own.
 */
export const settleAnalysisFailure = async (job: AnalysisJob, error: unknown) => {
  if (job.shutdown.aborted) {
    return;
  }
  const observed = await currentAnalysis(job);
  await settleUnstartedAnalysis(job, {
    status: observed.cancel_requested_at ? 'cancelled' : 'error',
    message: analysisFailureMessage(error, job.analyst.launched),
  });
};
