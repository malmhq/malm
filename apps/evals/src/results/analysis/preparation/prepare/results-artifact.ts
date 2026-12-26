import { evaluationResultsArtifactSchema } from '@malm/eval-contracts';
import { summarizeScenarioResults } from '../../../../grading/shared/summarize-scenario-results.ts';
import { agentColumns } from './trial-row.ts';
import type { AnalysisInput, ResultsTrial, ExecutionRecord, SourceIdentity } from './types.ts';

const summarize = (trials: ResultsTrial[], identity: SourceIdentity) =>
  summarizeScenarioResults(
    trials.map((trial) => ({ ...trial, execution_id: identity.execution_id })),
  );

const interfaceName = (config: AnalysisInput['config']) =>
  config.interface.kind === 'mcp-stdio' || config.interface.kind === 'mcp-http'
    ? 'mcp'
    : config.interface.kind;

const agentSummaries = (
  config: AnalysisInput['config'],
  trials: ResultsTrial[],
  identity: SourceIdentity,
) =>
  config.agents.trials.map((agent) => ({
    ...agentColumns(agent),
    summary: summarize(
      trials.filter(
        (trial) =>
          trial.coding_agent === agent.harness &&
          trial.model === agent.model &&
          trial.host === agent.host,
      ),
      identity,
    ),
  }));

export const buildResultsArtifact = (
  input: AnalysisInput,
  scope: {
    identity: SourceIdentity;
    status: string;
    first: ExecutionRecord;
    trials: ResultsTrial[];
  },
) => {
  const { identity, first, trials } = scope;
  return evaluationResultsArtifactSchema.parse({
    schema_version: '0.4.0',
    generated_at: first.created_at,
    evaluation_id: identity.evaluation_id,
    report: 'report.html',
    execution: {
      execution_id: identity.execution_id,
      company: input.config.company,
      status: scope.status === 'unknown' ? 'failed' : scope.status,
      created_at: first.created_at,
      finished_at: first.finished_at ?? null,
      failure: null,
      finalization_errors: [],
      grading_errors: [],
      interface: interfaceName(input.config),
      candidate: { kind: first.candidate.kind, ...first.candidate.identity },
      summary: summarize(trials, identity),
      coding_agents: agentSummaries(input.config, trials, identity),
      scenarios: input.config.scenarios.map((scenario) => ({
        id: scenario.id,
        task: scenario.prompt,
      })),
      trials,
    },
  });
};
