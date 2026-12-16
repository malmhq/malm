import { EvaluationError } from '../execution/errors.ts';
import { reviewErrors } from './errors.ts';
import { InvariantError } from '@malm/contracts';
import { v4 as randomUUID } from 'uuid';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { independentJudgmentSubmissionSchema } from '@malm/eval-contracts';
import { packageJudgeEvidence } from '../evidence/review/package-evidence.ts';
import { renderReviewPrompt } from '../grading/review/render-prompt.ts';
import type { selectSavedReviews } from '../grading/review/select-reviews.ts';
import { evaluationRuntimeFile } from '../runtime-file.ts';

/** A task snapshot is useful even when only deterministic checks are configured. */
export const prepareTrialReviewEvidence = async ({
  runDirectory,
  trialId,
  secrets,
  taskExecutionId,
}: {
  runDirectory: string;
  trialId: string;
  secrets: string[];
  taskExecutionId?: string | undefined;
}) => {
  const id = randomUUID();
  const directory = join(runDirectory, 'judgments', trialId, id);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const snapshot = await packageJudgeEvidence({
    runDirectory,
    snapshotDirectory: join(directory, 'evidence'),
    trialId,
    secrets,
    ...(taskExecutionId ? { taskExecutionId } : {}),
  });
  return { directory, id, snapshot };
};

/** Freeze each trial once; every fallback reads the same sanitized evidence and rubric. */
export const prepareReviewEvidence = async ({
  selection,
  secrets,
  redact,
  signal,
  taskExecutionId,
}: {
  selection: Awaited<ReturnType<typeof selectSavedReviews>>;
  secrets: string[];
  redact: (value: string) => string;
  signal?: AbortSignal | undefined;
  taskExecutionId?: string | undefined;
}) => {
  const schema = z.toJSONSchema(independentJudgmentSubmissionSchema, { target: 'draft-7' });
  const schemaBody = JSON.stringify(schema, null, 2);
  const skill = await readFile(evaluationRuntimeFile('grading/review/review-skill.md'), 'utf8');
  const revisions = new Map<
    string,
    { directory: string; id: string; snapshot: Awaited<ReturnType<typeof packageJudgeEvidence>> }
  >();
  for (const { trial } of selection.reviews) {
    if (revisions.has(trial.trial_id)) {
      continue;
    }
    signal?.throwIfAborted();
    revisions.set(
      trial.trial_id,
      await prepareTrialReviewEvidence({
        runDirectory: selection.directory,
        trialId: trial.trial_id,
        secrets,
        taskExecutionId,
      }),
    );
  }
  return selection.reviews.map((review) => {
    const revision = revisions.get(review.trial.trial_id);
    if (!revision) {
      throw new InvariantError('The trial evidence snapshot was not prepared.');
    }
    const expectation = JSON.stringify({ expectation: review.expectation.text });
    if (redact(expectation) !== expectation) {
      throw new EvaluationError(reviewErrors.expectationHoldsCredentials());
    }
    return {
      ...revision,
      schema,
      schemaBody,
      prompt: renderReviewPrompt(skill, review.expectation),
    };
  });
};
