import { passedKind } from '#/components/executions/execution-status';
import type { StatusChipKind } from '#/components/executions/execution-status';
import type { components } from '#/lib/api-schema.gen';

type Schemas = components['schemas'];
type Results = Schemas['executionResultsResponse']['execution'];
type Execution = Schemas['execution'];
type TrialSummary = Schemas['executionTrialSummary'];

export interface Column {
  key: string;
  kind: string;
  /** The kind as a list, for AgentIcons. */
  kinds: string[];
  model: string;
}
interface Cell {
  /** The first trial of the cell; the trial page switches between repetitions. */
  trialId: string | undefined;
  status: StatusChipKind;
  text: string;
}
export interface Grid {
  columns: Column[];
  rows: { scenario: string; cells: Cell[] }[];
}

/** What makes two trials the same agent: one grid column, one set of repetitions. */
export const agentKey = (agent: { coding_agent: string; model: string; auth_method: string }) =>
  `${agent.coding_agent}/${agent.model}/${agent.auth_method}`;

/** A finished run: every cell counts its passed trials; the cell is passed, failed or mixed. */
export const finishedGrid = (results: Results): Grid => ({
  columns: results.coding_agents.map((agent) => ({
    key: agentKey(agent),
    kind: agent.coding_agent,
    kinds: [agent.coding_agent],
    model: agent.model,
  })),
  rows: results.scenarios.map(({ id }) => ({
    scenario: id,
    cells: results.coding_agents.map((agent) => {
      const trials = results.trials.filter(
        (trial) => trial.scenario_id === id && agentKey(trial) === agentKey(agent),
      );
      const passed = trials.filter((trial) => trial.result === 'passed').length;
      return {
        trialId: trials[0]?.trial_id,
        status: passedKind(passed, trials.length),
        text: `${String(passed)}/${String(trials.length)}`,
      };
    }),
  })),
});

const settledStatuses = new Set(['completed', 'failed', 'cancelled']);

/**
 * A running run: each cell counts its settled trials, or says Queued while none has started. A cell
 * whose trials all settled is marked by how many completed; grades arrive when the run is done.
 */
export const runningGrid = (execution: Execution, trials: TrialSummary[]): Grid => {
  const { agents, scenarios } = execution.config_snapshot;
  return {
    columns: agents.trials.map((agent, index) => ({
      key: String(index),
      kind: agent.kind,
      kinds: [agent.kind],
      model: agent.model,
    })),
    rows: scenarios.map(({ id }) => ({
      scenario: id,
      cells: agents.trials.map((_, index) => {
        const own = trials.filter(
          (trial) => trial.scenario_id === id && trial.coding_agent_index === index,
        );
        const trialId = own[0]?.trial_id;
        const settled = own.filter((trial) => settledStatuses.has(trial.status)).length;
        if (own.every((trial) => trial.status === 'queued')) {
          return { trialId, status: 'queued', text: 'Queued' };
        }
        if (settled < own.length) {
          return {
            trialId,
            status: 'running',
            text: `${String(settled)} of ${String(own.length)}`,
          };
        }
        const completed = own.filter((trial) => trial.status === 'completed').length;
        return {
          trialId,
          status: passedKind(completed, own.length),
          text: `${String(completed)}/${String(own.length)}`,
        };
      }),
    })),
  };
};
