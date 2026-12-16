/** Regrade an execution and read the analysis report it holds, through the CLI only. */
import { dataOf, malm } from './cli.ts';
import type { Account, CliResult } from './cli.ts';
import { gradeSchema, resultsAnalysisSchema, watchSchema } from './shapes.schema.ts';

type Target = { readonly evaluation: string; readonly execution: string };

/** Submit a regrade; the request ID it returns is what `show --watch --request` follows. */
export const regrade = async (account: Account, target: Target) => {
  const grade = await malm(account, [
    'execution',
    'grade',
    '--evaluation',
    target.evaluation,
    '--execution',
    target.execution,
  ]);
  return { code: grade.code, request: dataOf(gradeSchema, grade).execution.request_id };
};

/** The analysis block of `execution results`; an execution that holds none is an error. */
export const analysisReport = async (account: Account, execution: string) => {
  const { analysis } = dataOf(
    resultsAnalysisSchema,
    await malm(account, ['execution', 'results', execution]),
  );
  if (analysis === null) {
    throw new Error('The execution holds no analysis.');
  }
  return analysis;
};

/** The stage and analysis state a finished watch last read. */
export const settledStages = (watch: CliResult) => {
  const { execution } = dataOf(watchSchema, watch);
  if (execution === null) {
    throw new Error('The watch read no execution.');
  }
  return [execution.stage, execution.stages.analysis.state];
};
