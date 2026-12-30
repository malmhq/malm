import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson, parseJson, sha256, toJsonValue } from '@malm/contracts';
import {
  analysisPreparationSchema,
  analysisTrialsSchema,
  analysisExecutionSchema,
  analysisCheckpointSchema,
  analysisSourceIdentity,
  analystSettings,
  savedAnalysisSchema,
  controllerExecutionSummarySchema,
  type analysisStepSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { prepareAnalysis } from '../../results/analysis/preparation/prepare.ts';
import {
  analyzeBundleEvidence,
  bundleEvidenceFiles,
} from '../../results/analysis/bundles/analyze.ts';
import { writeAnalysisFile } from '../../results/analysis/storage.ts';
import { executeProviderReview } from '../review/provider/execute.ts';
import { prepareReviewRuntime, reviewRuntimeRecipe } from '../review/runtime/prepare-runtime.ts';
import { readBoundedStdin } from '../../runtime/bounded-stdin.ts';
import { isCredentialFreeLocal } from './child-profile.ts';
import { localReviewScratch } from './bounded-scope.ts';
import { readPlanLoginSecrets } from '../review/credentials.ts';
import { executeReview } from '../review/execute-review.ts';
import { EvaluationError } from '../errors.ts';
import { childFailures } from './errors.ts';
import { resultsErrors } from '../../results/errors.ts';

const evidenceBudgetCodes = new Set(
  [
    resultsErrors.evidenceExceedsTransport,
    resultsErrors.analysisEvidenceOversized,
    resultsErrors.frozenArchiveOversized,
  ].map((failure) => failure().code),
);

/** The controller records each step, so a user can see what a long analysis is doing. */
const reportStep = (step: z.infer<typeof analysisStepSchema>) => {
  process.stdout.write(`telemetry ${step}\n`);
};

const inventoryAnalysisOutput = async (
  destination: string,
  secrets: {
    analysisId: string;
    modelNonce: string;
    modelKey: string | undefined;
    planLoginFile: string | undefined;
  },
) => {
  const inventory = [];
  const loginSecrets = await readPlanLoginSecrets(secrets.planLoginFile);
  const attempt = join('analysis', secrets.analysisId);
  // The frozen evidence, and the analyst's redacted reply when it answered.
  const attemptFiles = (
    await readdir(join(destination, attempt), { recursive: true, withFileTypes: true })
  )
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(destination.length + 1))
    .filter(
      (path) => path.startsWith(`${attempt}/evidence/`) || path === `${attempt}/response.txt`,
    );
  for (const path of ['analysis.json', 'report.html', ...attemptFiles]) {
    const body = await readFile(join(destination, path));
    if (
      body.includes(Buffer.from(secrets.modelNonce)) ||
      (secrets.modelKey && body.includes(Buffer.from(secrets.modelKey))) ||
      loginSecrets.some((secret) => body.includes(Buffer.from(secret)))
    ) {
      throw new EvaluationError(childFailures.analysisOutputHasNonce);
    }
    inventory.push({ path, bytes: body.length, sha256: sha256(body) });
  }
  return inventory;
};

try {
  if (!isCredentialFreeLocal(Object.keys(process.env))) {
    throw new EvaluationError(
      childFailures.credentialFreeRuntimeRequired('Analysis requires its credential-free runtime.'),
    );
  }
  const preparing = process.argv[1]?.endsWith('/controller-analysis-prepare.js') === true;
  const text = await readBoundedStdin(4 * 1024 ** 2, 'Analysis invocation exceeds its bound.');
  const raw = parseJson(text);
  const input = preparing
    ? analysisPreparationSchema.parse(raw)
    : analysisExecutionSchema.parse(raw);
  const reviewer = input.reviewer;
  const settings = analystSettings(reviewer, reviewer.harness === 'codex' ? 'high' : null);
  const identity = analysisSourceIdentity(input.source);
  if (settings.sha256 !== input.settings_sha256 || identity.sha256 !== input.source_sha256) {
    throw new EvaluationError(childFailures.analysisRuntimeDiffers);
  }
  const trialsText = await readFile(join(input.directory, 'trials.json'), 'utf8');
  if (sha256(Buffer.from(trialsText)) !== input.trials_sha256) {
    throw new EvaluationError(childFailures.analysisTrialMetadataDiffers);
  }
  const prepared = await prepareAnalysis({
    ...input,
    ...analysisTrialsSchema.parse(parseJson(trialsText)),
    protocol: 'analysis_prepare_v1',
  });
  const fingerprint = canonicalJson(
    toJsonValue({
      packet: prepared.packet,
      files: prepared.files.map((file) => ({
        path: file.path,
        sha256: sha256(Buffer.from(file.text)),
      })),
    }),
  ).hash;
  if (input.protocol === 'analysis_prepare_v1') {
    const evidence = bundleEvidenceFiles(prepared);
    await writeAnalysisFile(
      join(input.directory, 'prepared.json'),
      JSON.stringify({
        input_sha256: fingerprint,
        evidence_bytes: evidence.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0),
        evidence_files: evidence.length,
      }),
    );
  } else {
    if (input.input_sha256 !== fingerprint) {
      throw new EvaluationError(childFailures.analysisEvidenceChanged);
    }
    const stop = new AbortController();
    process.once('SIGTERM', () => {
      stop.abort();
    });
    process.once('SIGINT', () => {
      stop.abort();
    });
    const destination = join(input.directory, 'output');
    const result = await analyzeBundleEvidence(prepared, reviewer, {
      credential: input.model_key ?? input.model_nonce,
      outputDirectory: destination,
      analysisId: input.analysis_id,
      ...('kind' in input.source
        ? {}
        : { executionSummary: controllerExecutionSummarySchema.strip().parse(input.source) }),
      secrets: await readPlanLoginSecrets(input.plan_login_file),
      signal: stop.signal,
      prepareRuntime: async () => {
        reportStep('building_image');
        if (input.provider) {
          // A provider analysis builds its analyst sandbox from the pinned review recipe.
          const pinned = await reviewRuntimeRecipe(reviewer);
          reportStep('running');
          return {
            image_id: pinned.image,
            client_version: pinned.clientVersion,
            rewardkit_version: '0.2.3',
          };
        }
        const runtime = await prepareReviewRuntime(reviewer, stop.signal);
        reportStep('running');
        return runtime;
      },
      execute: (job) =>
        input.provider
          ? executeProviderReview(
              { ...job, ...(input.plan_login_file ? { planLogin: input.plan_login_file } : {}) },
              {
                directory: input.directory,
                python: input.python,
                provider: input.provider,
              },
            )
          : executeReview({
              ...job,
              ...(input.plan_login_file ? { planLogin: input.plan_login_file } : {}),
              ...(input.plan_login_file || input.model_key
                ? {}
                : { forwardedModel: { base_url: input.model_base_url } }),
              scratchRoot: localReviewScratch(input.directory),
            }),
    });
    if (result.recovery_required) {
      throw new EvaluationError(childFailures.analysisCaptureUncertain);
    }
    const record = savedAnalysisSchema.parse(
      parseJson(await readFile(join(destination, 'analysis.json'), 'utf8')),
    );
    const inventory = await inventoryAnalysisOutput(destination, {
      analysisId: input.analysis_id,
      modelNonce: input.model_nonce,
      modelKey: input.model_key,
      planLoginFile: input.plan_login_file,
    });
    const manifest = analysisCheckpointSchema.parse({
      protocol: 'evaluation_analysis_v1',
      org_id: identity.org_id,
      evaluation_id: identity.evaluation_id,
      execution_id: identity.execution_id,
      analysis_id: input.analysis_id,
      source_request_id: identity.request_id,
      source_sha256: input.source_sha256,
      input_sha256: input.input_sha256,
      settings_sha256: settings.sha256,
      status: record.status,
      files: inventory,
    });
    await writeAnalysisFile(
      join(input.directory, 'analysis-output.json'),
      JSON.stringify({ directory: destination, manifest }),
    );
  }
  process.stdout.write(JSON.stringify({ ok: true }) + '\n');
} catch (error) {
  // The controller owns the words a user reads; only this fixed code leaves the child.
  const tooLarge = error instanceof EvaluationError && evidenceBudgetCodes.has(error.detail.code);
  process.stderr.write(
    JSON.stringify({
      error: tooLarge ? 'ANALYSIS_EVIDENCE_TOO_LARGE' : 'CONTROLLER_ANALYSIS_FAILED',
    }) + '\n',
  );
  process.exitCode = 1;
}
