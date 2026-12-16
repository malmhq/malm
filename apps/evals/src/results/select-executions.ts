import { EvaluationError } from '../execution/errors.ts';
import { resultsErrors } from './errors.ts';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluationRoot, readExecutionRecord } from '../storage/execution-storage.ts';
import type { ResultRevisionSelection } from './selection/revision.schema.ts';
import { enoentErrorSchema, type ResultSelection } from './read-results.schema.ts';

const executionIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u;

export interface ReadResultsOptions {
  executionDirectory?: string | undefined;
  revisions?: ResultRevisionSelection | undefined;
}

const assertSelectionAllowed = (selection: ResultSelection, options: ReadResultsOptions) => {
  if (options.revisions && (!options.executionDirectory || !selection.execution_id)) {
    throw new EvaluationError(resultsErrors.pinnedResultsNeedDirectory());
  }
  if (selection.execution_id && !executionIdPattern.test(selection.execution_id)) {
    throw new EvaluationError(resultsErrors.executionIdInvalid());
  }
};

const listSavedEntries = (root: string) =>
  readdir(root, { withFileTypes: true }).catch((error) => {
    if (enoentErrorSchema.safeParse(error).success) {
      return [];
    }
    throw new EvaluationError(resultsErrors.executionsNotListable());
  });

const executionNames = async (
  root: string,
  selection: ResultSelection,
  executionDirectory: string | undefined,
) => {
  const entries = executionDirectory ? [] : await listSavedEntries(root);
  if (executionDirectory && selection.execution_id) {
    return [selection.execution_id];
  }
  return entries
    .filter(
      (entry) =>
        entry.isDirectory() &&
        executionIdPattern.test(entry.name) &&
        (!selection.execution_id || entry.name === selection.execution_id),
    )
    .map((entry) => entry.name);
};

const readExecutionRecords = async (root: string, names: string[], executionDirectory?: string) => {
  const records = await Promise.all(
    names.map(async (name) => {
      const directory = executionDirectory ?? join(root, name);
      return { directory, execution: await readExecutionRecord(directory) };
    }),
  );
  return records.sort(
    (a, b) =>
      b.execution.created_at.localeCompare(a.execution.created_at) ||
      b.execution.execution_id.localeCompare(a.execution.execution_id),
  );
};

/** Saved executions matching the selection, newest first. */
export const selectSavedExecutions = async (
  evaluationId: string,
  selection: ResultSelection,
  options: ReadResultsOptions,
) => {
  assertSelectionAllowed(selection, options);
  const root = join(evaluationRoot(evaluationId), 'executions');
  const names = await executionNames(root, selection, options.executionDirectory);
  if (!names.length) {
    throw new EvaluationError(
      selection.execution_id
        ? resultsErrors.executionNotFound(selection.execution_id, evaluationId)
        : resultsErrors.noExecutionsSaved(evaluationId),
    );
  }
  const records = await readExecutionRecords(root, names, options.executionDirectory);
  const selected = selection.scenario
    ? records.filter(({ execution }) =>
        execution.config.scenarios.some((scenario) => scenario.id === selection.scenario),
      )
    : records.slice(0, 1);
  if (!selected.length) {
    throw new EvaluationError(resultsErrors.scenarioNotFound(selection.scenario ?? ''));
  }
  return selected;
};
