import { parseJson, resourceIdSchema, ApiError } from '@malm/contracts';

import {
  automaticJudgmentStateSchema,
  trialRecordSchema,
  type EvalConfig,
  type workerSavedCheckpointSchema,
  type executionGradeRequestSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import type { ObjectStore } from '@malm/object-storage';

type Baseline = Pick<
  z.infer<typeof workerSavedCheckpointSchema>,
  'execution_id' | 'redaction_checked' | 'files' | 'attempts'
>;
type Requested = z.infer<typeof executionGradeRequestSchema>['trials'][number];
type Trial = z.infer<typeof trialRecordSchema>;
type State = z.infer<typeof automaticJudgmentStateSchema>;
type Request = {
  baseline: Baseline;
  trials: z.infer<typeof executionGradeRequestSchema>['trials'];
  config: EvalConfig;
  store: Pick<ObjectStore, 'readVerified'>;
  bucket: string;
  prefix: string;
  signal: AbortSignal;
};

const reviewSourceUnavailable = () =>
  new ApiError({
    status: 409,
    code: 'REVIEW_SOURCE_UNAVAILABLE',
    message: 'Select unresolved reviews from verified stopped task evidence.',
  });

const readBaselineFile = async <T extends z.ZodType>(request: Request, path: string, schema: T) => {
  const { baseline, store, bucket, prefix, signal } = request;
  const file = baseline.files.find((file) => file.path === path);
  if (!file || file.bytes > 1024 ** 2) {
    throw reviewSourceUnavailable();
  }
  const stream = await store.readVerified(
    { bucket, key: `${prefix}/objects/${file.sha256}`, ...file },
    signal,
  );
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      if (!Buffer.isBuffer(chunk)) {
        throw reviewSourceUnavailable();
      }
      chunks.push(chunk);
    }
    return schema.parse(parseJson(Buffer.concat(chunks).toString('utf8')));
  } finally {
    stream.destroy();
  }
};

const findStoppedAttempt = (baseline: Baseline, requested: Requested) => {
  const attempt = baseline.attempts.find(
    (attempt) => attempt.trial_id === requested.trial_id && attempt.attempt === requested.attempt,
  );
  if (!attempt || ['queued', 'running'].includes(attempt.status)) {
    throw reviewSourceUnavailable();
  }
  return attempt;
};

const trialMatches = (trial: Trial, baseline: Baseline, requested: Requested) =>
  trial.execution_id === baseline.execution_id &&
  trial.trial_id === requested.trial_id &&
  trial.attempt === requested.attempt;

/** The state file the attempt pins, which must be the live state or one of its revisions. */
const resolveStateFile = (
  baseline: Baseline,
  attempt: Baseline['attempts'][number],
  root: string,
) => {
  const path = attempt.judge_state?.path ?? `${root}state.json`;
  const reference = baseline.files.find((file) => file.path === path);
  const revision = path.slice(`${root}revisions/`.length).replace(/\.json$/u, '');
  const revisionValid =
    resourceIdSchema.safeParse(revision).success && path === `${root}revisions/${revision}.json`;
  if (!reference || (path !== `${root}state.json` && !revisionValid)) {
    throw reviewSourceUnavailable();
  }
  return { path, reference };
};

const hasFile = (baseline: Baseline, path: string, sha256: string) =>
  baseline.files.some((file) => file.path === path && file.sha256 === sha256);

const reviewsMatchExpectations = (state: State, expectedIds: string[]) =>
  new Set(state.reviews.map((review) => review.expectation_id)).size === expectedIds.length &&
  state.reviews.length === expectedIds.length &&
  state.reviews.every((review) => expectedIds.includes(review.expectation_id));

type StateContext = {
  baseline: Baseline;
  trial: Trial;
  harbor: string;
  root: string;
  expectedIds: string[];
};

const stateIdentityMatches = (state: State, { trial, harbor }: StateContext) =>
  state.execution_id === trial.execution_id &&
  state.trial_id === trial.trial_id &&
  state.task_execution_id === harbor &&
  state.status !== 'superseded';

const stateFilesMatch = (state: State, { baseline, trial, root }: StateContext) => {
  const { snapshot, checks } = state;
  if (!snapshot || !checks) {
    return false;
  }
  return (
    checks.path === `${root}checks.json` &&
    snapshot.path.startsWith(`judgments/${trial.trial_id}/`) &&
    hasFile(baseline, `${snapshot.path}/manifest.json`, snapshot.sha256) &&
    hasFile(baseline, checks.path, checks.sha256)
  );
};

const stateMatchesTrial = (state: State, context: StateContext) =>
  stateIdentityMatches(state, context) &&
  stateFilesMatch(state, context) &&
  reviewsMatchExpectations(state, context.expectedIds);

const selectOne = async (request: Request, requested: Requested) => {
  const { baseline, config } = request;
  const attempt = findStoppedAttempt(baseline, requested);
  const trial = await readBaselineFile(request, attempt.record, trialRecordSchema);
  const scenario = config.scenarios.find((scenario) => scenario.id === trial.scenario_id);
  const harbor = trial.harbor_trial_id;
  if (!trialMatches(trial, baseline, requested) || !harbor || !scenario) {
    throw reviewSourceUnavailable();
  }
  const root = `judgments/${trial.trial_id}/executions/${harbor}/`;
  const { path, reference } = resolveStateFile(baseline, attempt, root);
  const state = await readBaselineFile(request, path, automaticJudgmentStateSchema);
  const expectedIds = (scenario.expectations ?? []).map((expectation) => expectation.id);
  if (!stateMatchesTrial(state, { baseline, trial, harbor, root, expectedIds })) {
    throw reviewSourceUnavailable();
  }
  const pending = state.reviews.filter((review) => review.status !== 'completed').length;
  if (!pending) {
    throw reviewSourceUnavailable();
  }
  return { pending, source: { ...requested, source_state: { path, sha256: reference.sha256 } } };
};

/** Pin only unresolved reviews belonging to the selected stopped task attempts. */
export const selectJudgeSources = async (request: Request) => {
  if (!request.baseline.redaction_checked) {
    throw reviewSourceUnavailable();
  }
  let reviews = 0;
  const selected = [];
  for (const requested of request.trials) {
    request.signal.throwIfAborted();
    const { pending, source } = await selectOne(request, requested);
    reviews += pending;
    selected.push(source);
  }
  if (!reviews) {
    throw reviewSourceUnavailable();
  }
  return { trials: selected, reviews };
};
