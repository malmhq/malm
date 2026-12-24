import { EvaluationError } from '../../execution/errors.ts';
import { reviewErrors } from '../errors.ts';
import { readFile } from 'node:fs/promises';
import { dirname, basename } from 'node:path';
import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { frozenChecksSchema } from '../../grading/independent/frozen-checks.schema.ts';
import { configuredRequirements } from '../../grading/shared/configured-requirements.ts';
import { evidenceDigest } from '../../evidence/review/package-evidence.ts';
import { parseJson } from '@malm/contracts';
import {
  type automaticReviewStateSchema,
  independentReviewSubmissionSchema,
} from '@malm/eval-contracts';
import { loadAssignedTrials } from '../../grading/assigned/selection.ts';
import { readAutomaticReviewState } from '../../storage/review/read-automatic-state.ts';
import { resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import { verifyReviewEvidence } from '../../grading/review/validate-review.ts';
import { renderReviewPrompt } from '../../grading/review/render-prompt.ts';
import { evaluationRuntimeFile } from '../../runtime-file.ts';
import type { selectSavedReviews } from '../../grading/review/select-reviews.ts';
import type { prepareReviewEvidence } from '../prepare-review-evidence.ts';
import { assignedReviewSchema, type AssignedReview } from './assignment.schema.ts';

type SavedExecution = Awaited<ReturnType<typeof loadAssignedTrials>>['run'];
type SavedTrial = Awaited<ReturnType<typeof loadAssignedTrials>>['selected'][number]['trial'];
type AssignedTrial = AssignedReview['trials'][number];
type AutomaticReviewState = z.infer<typeof automaticReviewStateSchema>;
type AvailableSource = {
  data: AutomaticReviewState & {
    checks: NonNullable<AutomaticReviewState['checks']>;
    snapshot: NonNullable<AutomaticReviewState['snapshot']>;
  };
};

const readAvailableSource = async (
  directory: string,
  options: { run: SavedExecution; trial: SavedTrial; assigned: AssignedTrial },
): Promise<AvailableSource> => {
  const source = await readAutomaticReviewState(directory, {
    execution: options.run,
    trial: options.trial,
    reference: options.assigned.source_state,
  });
  if (source.status !== 'available' || !source.data.checks || !source.data.snapshot) {
    const cause = source.status === 'available' ? source.data.error : null;
    throw new EvaluationError(reviewErrors.assignedNeedsSealedSnapshot(cause));
  }
  return { data: { ...source.data, checks: source.data.checks, snapshot: source.data.snapshot } };
};

const verifyFrozenChecks = async (
  directory: string,
  options: {
    source: AvailableSource;
    trial: SavedTrial;
    scenario: SavedExecution['config']['scenarios'][number];
    harborTrialId: string;
  },
) => {
  const { source, scenario } = options;
  const checkBytes = await readFile(await resolveEvidencePath(directory, source.data.checks.path));
  const frozen = frozenChecksSchema.parse(parseJson(checkBytes.toString('utf8')));
  if (
    evidenceDigest(checkBytes) !== source.data.checks.sha256 ||
    frozen.task_execution_id !== options.harborTrialId ||
    frozen.evidence_sha256 !== source.data.snapshot.sha256 ||
    !isDeepStrictEqual(frozen.checks.requirements, configuredRequirements(scenario))
  ) {
    throw new EvaluationError(reviewErrors.assignedFrozenChecksChanged());
  }
};

const verifySnapshot = async (
  directory: string,
  options: { source: AvailableSource; run: SavedExecution; trial: SavedTrial },
) => {
  const { source, run, trial } = options;
  const snapshotDirectory = await resolveEvidencePath(directory, source.data.snapshot.path);
  const manifest = await verifyReviewEvidence(snapshotDirectory, source.data.snapshot.sha256);
  if (manifest.execution_id !== run.execution_id || manifest.trial_id !== trial.trial_id) {
    throw new EvaluationError(reviewErrors.assignedSnapshotOtherInputs());
  }
  const revision = dirname(snapshotDirectory);
  const id = basename(revision);
  if (source.data.snapshot.path !== `judgments/${trial.trial_id}/${id}/evidence`) {
    throw new EvaluationError(reviewErrors.assignedNeedsSnapshotNamespace());
  }
  return { snapshotDirectory, manifest, revision, id };
};

const queuedState = (source: AutomaticReviewState, queuedAt: string): AutomaticReviewState => {
  const data = structuredClone(source);
  data.status = 'queued';
  data.queued_at = queuedAt;
  data.started_at = null;
  data.finished_at = null;
  data.error = null;
  data.reviews = data.reviews.map((review) =>
    review.status === 'completed'
      ? review
      : { ...review, status: 'queued', attempt_id: null, path: null },
  );
  return data;
};

type PreparedEvidence = Awaited<ReturnType<typeof prepareReviewEvidence>>[number];
type TrialContext = {
  work: AssignedReview;
  run: SavedExecution;
  schema: PreparedEvidence['schema'];
  skill: string;
};

const prepareTrial = async (directory: string, context: TrialContext, trial: SavedTrial) => {
  const { work, run, schema, skill } = context;
  const schemaBody = JSON.stringify(schema, null, 2);
  const assigned = work.trials.find((entry) => entry.trial_id === trial.trial_id);
  const scenario = run.config.scenarios.find((entry) => entry.id === trial.scenario_id);
  if (!assigned || !scenario) {
    throw new EvaluationError(reviewErrors.assignedNeedsExactTrials());
  }
  const source = await readAvailableSource(directory, { run, trial, assigned });
  const harborTrialId = trial.harbor_trial_id;
  if (!harborTrialId) {
    throw new EvaluationError(reviewErrors.assignedNeedsNativeExecution());
  }
  await verifyFrozenChecks(directory, { source, trial, scenario, harborTrialId });
  const { snapshotDirectory, manifest, revision, id } = await verifySnapshot(directory, {
    source,
    run,
    trial,
  });
  const pending = (scenario.expectations ?? []).filter(
    (expectation) =>
      source.data.reviews.find((review) => review.expectation_id === expectation.id)?.status !==
      'completed',
  );
  if (!pending.length) {
    throw new EvaluationError(reviewErrors.noUnresolvedReviews());
  }
  const state = {
    path: `judgments/${trial.trial_id}/executions/${harborTrialId}/revisions/${work.request_id}.json`,
    data: queuedState(source.data, assigned.created_at),
  };
  const reviewer = work.reviewer;
  const reviews = pending.map((expectation) => ({
    trial,
    expectation,
    reviewers: [{ reviewer, source: 'task-model' as const, reasoning_effort: null }],
  }));
  const prepared: PreparedEvidence[] = pending.map((expectation) => ({
    directory: revision,
    id,
    snapshot: { directory: snapshotDirectory, sha256: source.data.snapshot.sha256, manifest },
    schema,
    schemaBody,
    prompt: renderReviewPrompt(skill, expectation),
  }));
  return { state, reviews, prepared };
};

export const prepareAssignedReviews = async (
  directory: string,
  input: AssignedReview,
  signal?: AbortSignal,
) => {
  const work = assignedReviewSchema.parse(input);
  const { run, selected } = await loadAssignedTrials(
    directory,
    {
      execution_id: work.execution_id,
      execution_sha256: work.execution_sha256,
      trials: work.trials.map((trial) => ({
        trial_id: trial.trial_id,
        attempt: trial.attempt,
        trial_sha256: trial.trial_sha256,
        grade_id: trial.grade_id,
        created_at: trial.created_at,
      })),
    },
    signal,
  );
  const selection: Awaited<ReturnType<typeof selectSavedReviews>> = {
    directory,
    record: run,
    config: { ...run.config, env: run.config.env ?? {} },
    reviews: [],
    concurrency: 1,
  };
  const prepared: Awaited<ReturnType<typeof prepareReviewEvidence>> = [];
  const states = new Map<
    string,
    { path: string; data: z.infer<typeof automaticReviewStateSchema> }
  >();
  const context = {
    work,
    run,
    schema: z.toJSONSchema(independentReviewSubmissionSchema, { target: 'draft-7' }),
    skill: await readFile(evaluationRuntimeFile('grading/review/review-skill.md'), 'utf8'),
  };
  for (const { trial } of selected) {
    signal?.throwIfAborted();
    const result = await prepareTrial(directory, context, trial);
    states.set(trial.trial_id, result.state);
    selection.reviews.push(...result.reviews);
    prepared.push(...result.prepared);
  }
  return { work, selection, prepared, states };
};
