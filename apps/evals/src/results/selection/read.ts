import { EvaluationError } from '../../execution/errors.ts';
import { resultsErrors } from '../errors.ts';
import { join } from 'node:path';
import type { z } from 'zod';
import { gradeSchema, type EvalExecutionRecord, type TrialRecord } from '@malm/eval-contracts';
import { getExecutionTrials } from '../../execution/enumerate-trials.ts';
import { readTrialRecords } from '../../storage/trial-storage.ts';
import { readGrades } from '../../storage/grade-storage.ts';
import { readEvidenceJson } from '../../evidence/utils/read-evidence-file.ts';
import { resultRevisionSelectionSchema, type ResultRevisionSelection } from './revision.schema.ts';

export const readResultTrials = async (
  directory: string,
  execution: EvalExecutionRecord,
  selection?: ResultRevisionSelection,
) => {
  if (!selection) {
    return readTrialRecords(directory);
  }
  const pinned = resultRevisionSelectionSchema.parse(selection);
  const expected = getExecutionTrials(execution).filter(
    (trial) =>
      !execution.selected_trial_ids || execution.selected_trial_ids.includes(trial.trial_id),
  );
  if (
    execution.status === 'running' ||
    pinned.length !== expected.length ||
    pinned.some((trial) => !expected.some((entry) => entry.trial_id === trial.trial_id))
  ) {
    throw new EvaluationError(resultsErrors.revisionNeedsCompleteSelection());
  }
  return readTrialRecords(directory, pinned);
};

const belongsToAttempt = (
  grade: z.infer<typeof gradeSchema>,
  id: string,
  context: { execution: EvalExecutionRecord; trial: TrialRecord },
) =>
  grade.grade_id === id &&
  grade.execution_id === context.execution.execution_id &&
  grade.trial_id === context.trial.trial_id &&
  grade.basis?.task_execution_id === (context.trial.harbor_trial_id ?? null);

export const readResultGrades = async (
  directory: string,
  context: {
    execution: EvalExecutionRecord;
    trial: TrialRecord;
    selection?: ResultRevisionSelection | undefined;
  },
) => {
  const { execution, trial, selection } = context;
  if (!selection) {
    return readGrades(directory, trial.trial_id, {
      active: execution.status === 'running',
      association: { execution: trial.harbor_trial_id ?? null },
    });
  }
  const id = selection.find((entry) => entry.trial_id === trial.trial_id)?.grade_id;
  if (!id) {
    return { latest: null, revisions: [] };
  }
  const source = await readEvidenceJson(directory, join('grades', trial.trial_id, `${id}.json`), {
    schema: gradeSchema,
    active: false,
  });
  if (source.status !== 'available' || !belongsToAttempt(source.data, id, context)) {
    throw new EvaluationError(resultsErrors.pinnedGradeUnavailable());
  }
  return { latest: source, revisions: [source] };
};
