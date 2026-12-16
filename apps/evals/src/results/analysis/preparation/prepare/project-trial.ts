import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAnalysisFile } from '../../storage.ts';
import { readAgentFeedback } from './feedback.ts';
import { verifiedGrade } from './grade.ts';
import { frozenConfiguration, readNativeRecords } from './native-records.ts';
import {
  frozenAttempt,
  frozenInventory,
  inventoryReader,
  openRetainedFiles,
} from './source-files.ts';
import { readAttemptTrace } from './trace.ts';
import { retainedTrialRow } from './trial-row.ts';
import type { Capture, NativeRecords, ResultsTrial, TrialExecution, TrialSource } from './types.ts';

const writeTrace = async (
  projection: string,
  trial: NativeRecords['trial'],
  trace: Awaited<ReturnType<typeof readAttemptTrace>>,
): Promise<string | null> => {
  if (!trace) {
    return null;
  }
  const path = `traces/${trial.trial_id}.json`;
  await mkdir(join(projection, 'traces'), { recursive: true });
  await writeAnalysisFile(join(projection, path), JSON.stringify(trace));
  return path;
};

const projectAttempt = async (
  source: TrialSource,
  run: TrialExecution,
): Promise<{ execution: NativeRecords['execution']; row: ResultsTrial }> => {
  const records = await readNativeRecords(source, run.identity);
  const { trial } = records;
  const { scenario, agent } = frozenConfiguration(run.config, trial);
  const { grade, result } = await verifiedGrade(source, trial, {
    scenario,
    collected: run.collected,
  });
  const trace = await readAttemptTrace(source, { records, collected: run.collected });
  const tracePath = await writeTrace(run.projection, trial, trace);
  const feedback = await readAgentFeedback(source, trial);
  if (!feedback) {
    run.collected.omissions.push(
      trial.trial_id + ': readable retained agent feedback unavailable.',
    );
  }
  const row = retainedTrialRow(trial, agent, { result, grade, tracePath, feedback });
  return { execution: records.execution, row };
};

/** Project one acknowledged attempt into a results row, verifying every byte against its inventory. */
export const projectTrial = async (capture: Capture, run: TrialExecution) => {
  const attempt = frozenAttempt(capture);
  const inventory = frozenInventory(capture);
  const files = await openRetainedFiles(join(run.directory, capture.directory));
  try {
    const read = inventoryReader(files, inventory);
    return await projectAttempt({ capture, attempt, inventory, read }, run);
  } finally {
    await files.close();
  }
};
