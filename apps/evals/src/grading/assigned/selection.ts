import { parseJson } from '@malm/contracts';
import { EvaluationError } from '../../execution/errors.ts';
import { gradingErrors } from '../errors.ts';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { runRecordSchema, trialRecordSchema, trialForId } from '@malm/eval-contracts';
import { evidenceDigest } from '../../evidence/review/package-evidence.ts';
import { resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import { trialAttemptDirectory } from '../../storage/trial-storage.ts';
import { assignedGradingSchema, type AssignedGrading } from './assignment.schema.ts';

type Run = ReturnType<typeof runRecordSchema.parse>;
type Work = ReturnType<typeof assignedGradingSchema.parse>;
type Assignment = Work['trials'][number];

const isFinalizedExecution = (source: Buffer, run: Run, work: Work) =>
  evidenceDigest(source) === work.execution_sha256 &&
  run.execution_id === work.execution_id &&
  run.status !== 'running';

const expectedTrial = (run: Run, assignment: Assignment) =>
  run.trials
    ? run.trials.find((entry) => entry.trial_id === assignment.trial_id)
    : trialForId(run.execution_id, run.config, assignment.trial_id);

type Trial = ReturnType<typeof trialRecordSchema.parse>;

interface LoadedTrial {
  bytes: Buffer;
  trial: Trial;
}

const matchesAssignment = ({ bytes, trial }: LoadedTrial, run: Run, assignment: Assignment) =>
  evidenceDigest(bytes) === assignment.trial_sha256 &&
  trial.execution_id === run.execution_id &&
  trial.trial_id === assignment.trial_id &&
  trial.attempt === assignment.attempt;

const matchesExpected = (trial: Trial, expected: ReturnType<typeof expectedTrial>) =>
  !!expected &&
  trial.scenario_id === expected.scenario_id &&
  trial.coding_agent_index === expected.coding_agent_index &&
  trial.repetition === expected.repetition;

const isTerminalAttempt = (loaded: LoadedTrial, run: Run, assignment: Assignment) =>
  matchesAssignment(loaded, run, assignment) &&
  matchesExpected(loaded.trial, expectedTrial(run, assignment)) &&
  !['queued', 'running'].includes(loaded.trial.status);

const loadTrialAttempt = async (directory: string, run: Run, assignment: Assignment) => {
  const path = relative(
    directory,
    join(trialAttemptDirectory(directory, assignment), 'trial.json'),
  );
  const bytes = await readFile(await resolveEvidencePath(directory, path));
  const trial = trialRecordSchema.parse(parseJson(bytes.toString('utf8')));
  if (!isTerminalAttempt({ bytes, trial }, run, assignment)) {
    throw new EvaluationError(gradingErrors.assignedTrialSnapshotInexact());
  }
  return { assignment, trial };
};

export const loadAssignedTrials = async (
  directory: string,
  input: AssignedGrading,
  signal?: AbortSignal,
) => {
  const work = assignedGradingSchema.parse(input);
  if (!isAbsolute(directory)) {
    throw new EvaluationError(gradingErrors.assignedDirectoryNotAbsolute());
  }
  signal?.throwIfAborted();
  const source = await readFile(await resolveEvidencePath(directory, 'execution.json'));
  const run = runRecordSchema.parse(parseJson(source.toString('utf8')));
  if (!isFinalizedExecution(source, run, work)) {
    throw new EvaluationError(gradingErrors.assignedExecutionSnapshotInexact());
  }
  const selected = [];
  for (const assignment of work.trials) {
    signal?.throwIfAborted();
    selected.push(await loadTrialAttempt(directory, run, assignment));
  }
  return { work, run, selected };
};
