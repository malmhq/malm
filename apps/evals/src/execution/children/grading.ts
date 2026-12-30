import { join } from 'node:path';
import { canonicalJson, parseJson, toJsonValue } from '@malm/contracts';
import {
  evalAgentCredentialEnv,
  controllerSavedRuntimeInvocationSchema,
  controllerSavedGradeReplySchema,
  controllerSavedTrialCheckpointSchema,
  savedCheckpointLimits,
} from '@malm/eval-contracts';
import { gradeAssignedTrials } from '../../grading/assigned/grade.ts';
import { readBoundedStdin } from '../../runtime/bounded-stdin.ts';
import { atomicFile } from '../../storage/io/atomic-file.ts';
import { reader } from '../../supervision/capture/files.ts';
import { localReviewScratch, localRuntimeScope } from './bounded-scope.ts';
import { isCredentialFreeLocal } from './child-profile.ts';
import { reviewAssignedTrials } from '../../review/assigned/execute.ts';
import { executeReview } from '../review/execute-review.ts';
import { executeProviderReview } from '../review/provider/execute.ts';
import { prepareReviewRuntime, reviewRuntimeRecipe } from '../review/runtime/prepare-runtime.ts';
import {
  addKeptFiles,
  assertFilesUnchanged,
  copyObservation,
  keepReviewState,
  sealedGrade,
  singleRevision,
  type FileEntry,
  type Input,
  type Source,
} from './saved-grading-evidence.ts';
import { EvaluationError } from '../errors.ts';
import { childFailures } from './errors.ts';

type ReviewInput = Extract<Input, { protocol: 'controller_saved_judge_v1' }>;
type Attempt = NonNullable<Input['source']['attempts'][number]>;

const loadInvocation = async (reviewing: boolean) => {
  const text = await readBoundedStdin(
    2 * savedCheckpointLimits.metadata,
    'Saved grading metadata exceeds its allowance.',
  );
  const input = controllerSavedRuntimeInvocationSchema.parse(parseJson(text));
  if (reviewing !== (input.protocol === 'controller_saved_judge_v1')) {
    throw new EvaluationError(childFailures.savedActionEntryMissing);
  }
  return input;
};

const abortOnSignals = () => {
  const stop = new AbortController();
  process.once('SIGTERM', () => {
    stop.abort();
  });
  process.once('SIGINT', () => {
    stop.abort();
  });
  return stop;
};

// A local container reads its API key from the agent's own variable; a plan reviewer has
// none and reads its mounted login. No forwarder binds either.
const reviewerRoute = (input: ReviewInput) => {
  const keyEnv = evalAgentCredentialEnv(input.reviewer);
  const local = input.model_key !== undefined || input.plan_login_file !== undefined;
  const keyEnvironment =
    keyEnv === undefined ? {} : { [keyEnv]: input.model_key ?? input.model_nonce };
  const environment = local ? keyEnvironment : { MALM_REVIEWER_NONCE: input.model_nonce };
  return {
    environment,
    ...(input.plan_login_file ? { planLogin: input.plan_login_file } : {}),
    ...(local
      ? {}
      : {
          modelCredentials: [
            {
              trial_id: input.revision.trial_id,
              attempt: input.revision.attempt,
              credential_env: 'MALM_REVIEWER_NONCE',
              base_url: input.model_base_url,
            },
          ],
        }),
  };
};

const executeReviewJob = async (
  input: ReviewInput,
  job: Parameters<typeof executeReview>[0],
  reviewerCapture: { uncertain: boolean },
) => {
  let response;
  try {
    response = input.provider
      ? await executeProviderReview(job, {
          directory: input.directory,
          python: input.python,
          provider: input.provider,
        })
      : await executeReview({
          ...job,
          scratchRoot: localReviewScratch(input.directory),
        });
  } catch (error) {
    reviewerCapture.uncertain = true;
    throw error;
  }
  reviewerCapture.uncertain ||= response.retryable === false;
  return response;
};

const prepareReviewerRuntime = async (
  input: ReviewInput,
  reviewer: Parameters<typeof reviewRuntimeRecipe>[0],
  signal: AbortSignal,
) => {
  if (input.provider) {
    // A provider review builds its reviewer sandbox from the pinned review recipe.
    const pinned = await reviewRuntimeRecipe(reviewer);
    return {
      image_id: pinned.image,
      client_version: pinned.clientVersion,
      rewardkit_version: '0.2.3' as const,
    };
  }
  // Local Docker has no release catalog check: build or reuse the sealed recipe's image.
  return prepareReviewRuntime(reviewer, signal);
};

const reviewAssignedTrial = async (
  input: ReviewInput,
  context: {
    assigned: { execution_id: string; execution_sha256: string };
    trialSha256: string;
    reviewState: NonNullable<Attempt['judge_state']>;
    signal: AbortSignal;
  },
) => {
  const reviewerCapture = { uncertain: false };
  const result = await reviewAssignedTrials(
    input.directory,
    {
      execution_id: context.assigned.execution_id,
      execution_sha256: context.assigned.execution_sha256,
      request_id: input.scope.request_id,
      reviewer: input.reviewer,
      trials: [
        {
          ...input.revision,
          trial_sha256: context.trialSha256,
          source_state: context.reviewState,
        },
      ],
    },
    {
      signal: context.signal,
      ...reviewerRoute(input),
      prepareRuntime: (reviewer) => prepareReviewerRuntime(input, reviewer, context.signal),
      execute: (job) => executeReviewJob(input, job, reviewerCapture),
    },
  );
  if (reviewerCapture.uncertain) {
    throw new EvaluationError(childFailures.reviewerCaptureUncertain);
  }
  const state = result.states[0];
  if (result.states.length !== 1 || !state || state.trial_id !== input.revision.trial_id) {
    throw new EvaluationError(childFailures.reviewerStateDiffers);
  }
  return { state, revisions: result.revisions };
};

const frozenRecords = (input: Input, gradePath: string) => {
  const baseline = input.baseline ?? input.source;
  const attempt = input.baseline?.attempt ?? input.source.attempts[0];
  if (!attempt || baseline.files.some((file) => file.path === gradePath)) {
    throw new EvaluationError(childFailures.gradeRevisionUnavailable);
  }
  return { baseline, attempt };
};

const findOriginalRecords = (baseline: { files: FileEntry[] }, attempt: Attempt) => {
  const execution = baseline.files.find((file) => file.path === 'execution.json');
  const trial = baseline.files.find((file) => file.path === attempt.record);
  if (!execution || !trial) {
    throw new EvaluationError(childFailures.savedGradingRecordsMissing);
  }
  return { execution, trial };
};

const reviewOrGrade = async (
  input: Input,
  context: { attempt: Attempt; execution: FileEntry; trial: FileEntry },
) => {
  const stop = abortOnSignals();
  const assigned = {
    execution_id: input.scope.execution_id,
    execution_sha256: context.execution.sha256,
    trials: [
      {
        ...input.revision,
        trial_sha256: context.trial.sha256,
        ...(context.attempt.judge_state ? { judge_state: context.attempt.judge_state } : {}),
      },
    ],
  };
  if (input.protocol !== 'controller_saved_judge_v1') {
    const revisions = await gradeAssignedTrials(input.directory, assigned, stop.signal);
    return { revisions, attempt: context.attempt };
  }
  if (!context.attempt.judge_state) {
    throw new EvaluationError(childFailures.savedReviewStateMissing);
  }
  const reviewed = await reviewAssignedTrial(input, {
    assigned,
    trialSha256: context.trial.sha256,
    reviewState: context.attempt.judge_state,
    signal: stop.signal,
  });
  return {
    revisions: reviewed.revisions,
    attempt: {
      ...context.attempt,
      judge_state: { path: reviewed.state.path, sha256: reviewed.state.sha256 },
    },
  };
};

const runGrading = async (input: Input, source: Source, reviewing: boolean) => {
  const gradePath = `grades/${input.revision.trial_id}/${input.revision.grade_id}.json`;
  const { baseline, attempt: original } = frozenRecords(input, gradePath);
  await assertFilesUnchanged(source, baseline.files);
  const { execution, trial } = findOriginalRecords(baseline, original);
  const { revisions, attempt } = await reviewOrGrade(input, {
    attempt: original,
    execution,
    trial,
  });
  const revision = singleRevision(revisions, input.directory, gradePath);
  await assertFilesUnchanged(source, baseline.files);
  const keep = new Set<string>();
  const observationSnapshot = attempt.judge_state
    ? await keepReviewState(source, attempt.judge_state.path, keep)
    : undefined;
  const files = new Map<string, FileEntry>(input.source.files.map((file) => [file.path, file]));
  if (observationSnapshot) {
    await copyObservation(source, files, { execution, trial, snapshotPath: observationSnapshot });
  }
  await addKeptFiles(source, { files, keep, input });
  files.set(gradePath, await sealedGrade(source, gradePath, revision.sha256));
  return controllerSavedTrialCheckpointSchema.parse({
    ...input.scope,
    protocol: 'controller_saved_trial_v1',
    action: reviewing ? 'judge' : 'grade',
    source_checkpoint: input.source_checkpoint,
    source: input.source,
    attempt: { ...attempt, grade: gradePath },
    files: [...files.values()],
  });
};

const writeReply = async (
  directory: string,
  manifest: Awaited<ReturnType<typeof runGrading>>,
  limits: Awaited<ReturnType<typeof localRuntimeScope>>,
) => {
  const encoded = canonicalJson(toJsonValue(manifest));
  if (encoded.bytes.length > savedCheckpointLimits.metadata) {
    throw new EvaluationError(childFailures.gradingCheckpointOversized);
  }
  const path = join(directory, 'saved-grading.json');
  await atomicFile(path, encoded.bytes);
  process.stdout.write(
    JSON.stringify(
      controllerSavedGradeReplySchema.parse({
        path,
        sha256: encoded.hash,
        bytes: encoded.bytes.length,
        resources: {
          ...limits.bounds,
          memory_peak: await limits.memoryPeak(),
        },
      }),
    ) + '\n',
  );
};

try {
  if (!isCredentialFreeLocal(Object.keys(process.env))) {
    throw new EvaluationError(
      childFailures.credentialFreeRuntimeRequired(
        'Saved grading requires its credential-free profile.',
      ),
    );
  }
  const reviewing = process.argv[1]?.endsWith('/controller-judge.js') === true;
  const limits = await localRuntimeScope();
  const input = await loadInvocation(reviewing);
  const source = await reader(input.directory, []);
  try {
    await writeReply(input.directory, await runGrading(input, source, reviewing), limits);
  } finally {
    await source.close();
  }
} catch (error) {
  process.stderr.write(
    JSON.stringify({
      error: 'CONTROLLER_SAVED_GRADE_FAILED',
      ...(error instanceof EvaluationError ? { code: error.detail.code } : {}),
      message: error instanceof Error ? error.message : String(error),
    }) + '\n',
  );
  process.exitCode = 1;
}
