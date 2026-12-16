import { join } from 'node:path';
import { parseJson, resourceIdSchema } from '@malm/contracts';

import {
  automaticJudgmentStateSchema,
  type EvalRunRecord,
  type TrialRecord,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { reviewStateReferenceSchema } from './state-reference.schema.ts';
import { evidenceDigest } from '../../evidence/review/package-evidence.ts';
import { readArtifact, readEvidenceJson } from '../../evidence/utils/read-evidence-file.ts';

type ReviewStateReference = z.infer<typeof reviewStateReferenceSchema>;

const outsideExecution = (original: string, path: string) => {
  const prefix = original.slice(0, -'state.json'.length) + 'revisions/';
  const id = path.slice(prefix.length).replace(/\.json$/u, '');
  return !resourceIdSchema.safeParse(id).success || path !== `${prefix}${id}.json`;
};

const readSelectedRevision = async (
  directory: string,
  path: string,
  selected: ReviewStateReference,
) => {
  const bytes = await readArtifact(directory, path);
  if (bytes.status !== 'available') {
    return bytes;
  }
  if (evidenceDigest(bytes.data) !== selected.sha256) {
    return { status: 'unavailable' as const, path, reason: 'Review revision bytes changed.' };
  }
  try {
    return {
      status: 'available' as const,
      path,
      data: automaticJudgmentStateSchema.parse(parseJson(bytes.data.toString('utf8'))),
    };
  } catch {
    return { status: 'unavailable' as const, path, reason: 'Invalid review revision.' };
  }
};

type AutomaticReviewState = z.infer<typeof automaticJudgmentStateSchema>;

const expectationsMatch = (
  data: AutomaticReviewState,
  execution: EvalRunRecord,
  trial: TrialRecord,
) => {
  const scenario = execution.config.scenarios.find((entry) => entry.id === trial.scenario_id);
  const ids = data.reviews.map((review) => review.expectation_id);
  const expected = scenario?.expectations?.map((expectation) => expectation.id) ?? [];
  return (
    new Set(ids).size === ids.length &&
    ids.length === expected.length &&
    ids.every((id) => expected.includes(id))
  );
};

const stateMatchesExecution = (
  data: AutomaticReviewState,
  execution: EvalRunRecord,
  trial: TrialRecord,
) =>
  data.execution_id === execution.execution_id &&
  data.trial_id === trial.trial_id &&
  data.task_execution_id === trial.harbor_trial_id &&
  data.status !== 'superseded' &&
  expectationsMatch(data, execution, trial);

const locateState = (trial: TrialRecord, reference: ReviewStateReference | undefined) => {
  const original = join(
    'judgments',
    trial.trial_id,
    'executions',
    trial.harbor_trial_id ?? 'not-started',
    'state.json',
  );
  const selected = reference ? reviewStateReferenceSchema.parse(reference) : undefined;
  return { original, selected, path: selected?.path ?? original };
};

const readState = (
  directory: string,
  located: ReturnType<typeof locateState>,
  execution: EvalRunRecord,
) =>
  located.selected
    ? readSelectedRevision(directory, located.path, located.selected)
    : readEvidenceJson(directory, located.path, {
        schema: automaticJudgmentStateSchema,
        active: execution.status === 'running',
      });

/** Select only the current execution. Historical or superseded reviews cannot attach to a rerun. */
export const readAutomaticReviewState = async (
  directory: string,
  subject: {
    execution: EvalRunRecord;
    trial: TrialRecord;
    reference?: ReviewStateReference | undefined;
  },
) => {
  const { execution, trial, reference } = subject;
  const located = locateState(trial, reference);
  const { original, selected, path } = located;
  if (selected && path !== original && outsideExecution(original, path)) {
    return {
      status: 'unavailable' as const,
      path,
      reason: 'Review revision is outside this task execution.',
    };
  }
  const source = await readState(directory, located, execution);
  if (source.status !== 'available') {
    return source;
  }
  if (!stateMatchesExecution(source.data, execution, trial)) {
    return {
      status: 'unavailable' as const,
      path,
      reason: 'The review state does not match the current task execution and saved expectations.',
    };
  }
  return source;
};
