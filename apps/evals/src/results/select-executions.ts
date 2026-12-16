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
    throw new Error('Pinned results require one explicit execution directory and ID.');
  }
  if (selection.execution_id && !executionIdPattern.test(selection.execution_id)) {
    throw new Error(
      'Invalid execution ID. Use the exact saved execution_id from malm eval execute; it cannot contain path separators.',
    );
  }
};

const listSavedEntries = (root: string) =>
  readdir(root, { withFileTypes: true }).catch((error) => {
    if (enoentErrorSchema.safeParse(error).success) {
      return [];
    }
    throw new Error(
      'Saved executions could not be listed. Check read permissions on the evaluation executions directory before retrying results.',
    );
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
    throw new Error(
      selection.execution_id
        ? `Execution ${selection.execution_id} was not found for ${evaluationId}. Remove --run to inspect the latest execution.`
        : `No executions are saved for ${evaluationId}. Run malm eval execute --evaluation ${evaluationId} after preparing and authorizing the evaluation.`,
    );
  }
  const records = await readExecutionRecords(root, names, options.executionDirectory);
  const selected = selection.scenario
    ? records.filter(({ execution }) =>
        execution.config.scenarios.some((scenario) => scenario.id === selection.scenario),
      )
    : records.slice(0, 1);
  if (!selected.length) {
    throw new Error(
      `Scenario ${selection.scenario ?? ''} was not found in the selected saved executions. Use a scenario ID from the execution's original configuration.`,
    );
  }
  return selected;
};
