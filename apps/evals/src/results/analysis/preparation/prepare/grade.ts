import { EvaluationError } from '../../../../execution/errors.ts';
import { resultsErrors } from '../../../errors.ts';
import { basename } from 'node:path';
import { canonicalJson, sha256, toJsonValue } from '@malm/contracts';
import { gradeSchema, trialGradeVerdict } from '@malm/eval-contracts';
import { scenarioResult } from '../../../../grading/shared/scenario-result.ts';
import { configuredRequirements } from '../../../../grading/shared/configured-requirements.ts';
import { credentialFile } from '../../../../evidence/review/package-evidence.ts';
import { observationDocumentReferences } from '../observation-documents.ts';
import { readParsed } from './source-files.ts';
import type { Collected, Grade, Scenario, TrialRecord, TrialSource } from './types.ts';

const requirementsHash = (value: Parameters<typeof toJsonValue>[0]) =>
  canonicalJson(toJsonValue(value)).hash;

const readGrade = async (
  source: TrialSource,
  trial: TrialRecord,
  scenario: Scenario,
): Promise<Grade | null> => {
  if (!source.attempt.grade) {
    return null;
  }
  const grade = await readParsed(source.read, source.attempt.grade, gradeSchema);
  if (
    grade.execution_id !== trial.execution_id ||
    grade.trial_id !== trial.trial_id ||
    requirementsHash(grade.checks.requirements) !==
      requirementsHash(configuredRequirements(scenario))
  ) {
    throw new EvaluationError(resultsErrors.gradeDiffersFromScenario());
  }
  return grade;
};

/** The acknowledged grading head must name the grade file the attempt retained. */
const acknowledgedHead = (source: TrialSource) => {
  const { attempt, capture, inventory } = source;
  const head = capture.entry.grading_revision ?? capture.entry.grading;
  const gradeHash = attempt.grade
    ? inventory.find((file) => file.path === attempt.grade)?.sha256
    : null;
  if (head && head.grade_sha256 !== gradeHash) {
    throw new EvaluationError(resultsErrors.gradingRevisionNotSelected());
  }
  return head;
};

const collectObservationDocuments = async (
  source: TrialSource,
  trial: TrialRecord,
  scope: { scenario: Scenario; grade: Grade; collected: Collected },
): Promise<void> => {
  for (const path of observationDocumentReferences(scope.scenario, scope.grade)) {
    if (
      !source.inventory.some((file) => file.path === path) ||
      credentialFile.test(basename(path))
    ) {
      scope.collected.omissions.push(
        trial.trial_id + ': controller observation receipt is unavailable.',
      );
      continue;
    }
    const body = await source.read(path);
    scope.collected.documents.push({
      trial_id: trial.trial_id,
      path,
      text: body.toString('utf8'),
      sha256: sha256(body),
    });
  }
};

const gradedResult = (
  trial: TrialRecord,
  grade: Grade | null,
  graded: boolean,
): ReturnType<typeof scenarioResult> | 'error' | 'not_graded' => {
  if (graded && grade) {
    return scenarioResult(grade.checks, grade.reviews);
  }
  return trial.status === 'failed' ? 'error' : 'not_graded';
};

/** Read, verify and score the attempt's grade, collecting the controller receipts it cites. */
export const verifiedGrade = async (
  source: TrialSource,
  trial: TrialRecord,
  scope: { scenario: Scenario; collected: Collected },
) => {
  const grade = await readGrade(source, trial, scope.scenario);
  const head = acknowledgedHead(source);
  if (grade) {
    await collectObservationDocuments(source, trial, { ...scope, grade });
  }
  if (head && head.verdict !== trialGradeVerdict(source.attempt, grade)) {
    throw new EvaluationError(resultsErrors.gradeVerdictNotReproduced());
  }
  const result = gradedResult(trial, grade, Boolean(head && head.verdict !== 'incomplete'));
  return { grade, result };
};
