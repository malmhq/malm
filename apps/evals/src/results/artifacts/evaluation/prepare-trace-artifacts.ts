import { EvaluationError } from '../../../execution/errors.ts';
import { resultsErrors } from '../../errors.ts';
import { readEvidenceJson } from '../../../evidence/utils/read-evidence-file.ts';
import { readHarborTrajectory } from '../../../evidence/harbor/read-harbor-evidence.ts';
import { resolvePublicRedactionSecrets } from '../../../credentials.ts';
import type { EvaluationResults } from '../../read-results.ts';
import { savedEnvironmentSchema } from '../../html/trace/render-trace.schema.ts';
import { toEvaluationTraceArtifact } from './evaluation-trace.ts';
import { evaluationTraceArtifactSchema, type EvaluationTraceArtifact } from '@malm/eval-contracts';

type Execution = EvaluationResults['executions'][number];

type TraceArtifactOptions = {
  secrets?: string[] | undefined;
  retainedTraces?: EvaluationTraceArtifact[] | undefined;
  complete?: boolean | undefined;
};

const traceFile = (trace: EvaluationTraceArtifact) => {
  const filename = `${trace.trial_id}.json`;
  return { filename, path: `traces/${filename}`, trace };
};

const retainedTraceArtifacts = (
  results: EvaluationResults,
  execution: Execution,
  retainedTraces: EvaluationTraceArtifact[],
) => {
  const seen = new Set<string>();
  return retainedTraces.map((value) => {
    const trace = evaluationTraceArtifactSchema.parse(value);
    const trial = execution.trials.find((entry) => entry.trial.trial_id === trace.trial_id)?.trial;
    if (
      seen.has(trace.trial_id) ||
      trace.evaluation_id !== results.evaluation_id ||
      trace.execution_id !== execution.execution_id ||
      !trial ||
      trace.attempt !== trial.attempt ||
      trace.scenario_id !== trial.scenario_id
    ) {
      throw new EvaluationError(resultsErrors.retainedTraceDiffers());
    }
    seen.add(trace.trial_id);
    return traceFile(trace);
  });
};

const redactionSecrets = async (execution: Execution, suppliedSecrets: string[] | undefined) => {
  const savedExecution = await readEvidenceJson(execution.directory, 'execution.json', {
    schema: savedEnvironmentSchema,
    active: false,
  });
  if (suppliedSecrets !== undefined) {
    return suppliedSecrets;
  }
  if (savedExecution.status !== 'available') {
    return null;
  }
  return resolvePublicRedactionSecrets(savedExecution.data.config);
};

const trialTraceArtifact = async (
  results: EvaluationResults,
  entry: Execution['trials'][number],
  context: { execution: Execution; generatedAt: string; secrets: string[]; complete: boolean },
) => {
  const { execution } = context;
  const harbor = entry.evidence.harbor;
  if (!('task_history' in harbor) || harbor.task_history.status !== 'available') {
    return null;
  }
  const source = await readHarborTrajectory(
    execution.directory,
    harbor.task_history.path,
    entry.trial.status === 'running',
  );
  if (source.status !== 'available') {
    return null;
  }
  return traceFile(
    toEvaluationTraceArtifact(source.data, {
      generatedAt: context.generatedAt,
      evaluationId: results.evaluation_id,
      executionId: execution.execution_id,
      trialId: entry.trial.trial_id,
      attempt: entry.trial.attempt,
      scenarioId: entry.trial.scenario_id,
      secrets: context.secrets,
      workingDirectory: execution.runtime.working_directory,
      complete: context.complete,
    }),
  );
};

export const prepareTraceArtifacts = async (
  results: EvaluationResults,
  generatedAt: string,
  options: TraceArtifactOptions = {},
) => {
  const [execution] = results.executions;
  if (!execution) {
    return [];
  }
  if (options.retainedTraces) {
    return retainedTraceArtifacts(results, execution, options.retainedTraces);
  }
  const secrets = await redactionSecrets(execution, options.secrets);
  if (!secrets) {
    return [];
  }
  const context = { execution, generatedAt, secrets, complete: options.complete ?? false };
  const traces = await Promise.all(
    execution.trials.map((entry) => trialTraceArtifact(results, entry, context)),
  );
  return traces.filter((trace) => trace !== null);
};
