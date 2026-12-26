import { agentModelLabel } from '@malm/eval-contracts/model-label';
import { countKinds } from '#/components/executions/execution-status';
import type { StatusChipKind } from '#/components/executions/execution-status';
import type { components } from '#/lib/api-schema.gen';

type Schemas = components['schemas'];
type Results = Schemas['executionResultsResponse']['execution'];
type Execution = Schemas['execution'];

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
export const agentKey = (agent: {
  coding_agent: string;
  model: string;
  host?: string;
  auth_method: string;
}) => `${agent.coding_agent}/${agent.model}/${agent.host ?? ''}/${agent.auth_method}`;

/** A trial listed without evidence: never started, or its evidence was lost. */
const hasNoEvidence = (trial: Results['trials'][number]) =>
  trial.result === 'not_graded' &&
  trial.grade_status === 'unavailable' &&
  trial.trace.status === 'unavailable' &&
  trial.started_at === undefined;

/** A finished run: the server's counts and status for each cell. */
export const finishedGrid = (results: Results): Grid => ({
  columns: results.coding_agents.map((agent) => ({
    key: agentKey(agent),
    kind: agent.coding_agent,
    kinds: [agent.coding_agent],
    model: agentModelLabel(agent),
  })),
  rows: results.scenarios.map(({ id }) => ({
    scenario: id,
    cells: results.coding_agents.map((agent) => {
      const trials = results.trials.filter(
        (trial) => trial.scenario_id === id && agentKey(trial) === agentKey(agent),
      );
      const trialId = trials.find((trial) => !hasNoEvidence(trial))?.trial_id;
      if (trials.length > 0 && trialId === undefined) {
        const unstarted = trials.every((trial) => trial.execution_status === 'not_started');
        return { trialId, status: unstarted ? 'unstarted' : 'unavailable', text: '' };
      }
      const cell = results.cells.find(
        (own) => own.scenario_id === id && agentKey(own) === agentKey(agent),
      );
      // The server calls a cell failed when nothing passed, also when no trial got a verdict.
      const noVerdict =
        cell?.status === 'failed' && !trials.some((trial) => trial.result === 'failed');
      return {
        trialId,
        status: cell && !noVerdict ? countKinds[cell.status] : 'unavailable',
        text: `${String(cell?.trials_passed ?? 0)}/${String(cell?.trials_total ?? 0)}`,
      };
    }),
  })),
});

/**
 * A running run: each cell shows its settled trials, or says Queued while none has started. A cell
 * keeps the running mark until the results are in, so a check always means passed.
 */
export const runningGrid = (execution: Execution): Grid => {
  const { agents, scenarios } = execution.config_snapshot;
  return {
    columns: agents.trials.map((agent, index) => ({
      key: String(index),
      kind: agent.harness,
      kinds: [agent.harness],
      model: agentModelLabel(agent),
    })),
    rows: scenarios.map(({ id }) => ({
      scenario: id,
      cells: agents.trials.map((_, index) => {
        const cell = execution.live?.cells.find(
          (own) => own.scenario_id === id && own.coding_agent_index === index,
        );
        if (cell?.status !== 'running') {
          return { trialId: cell?.trial_id, status: 'queued', text: 'Queued' };
        }
        const separator = cell.trials_done < cell.trials_total ? ' of ' : '/';
        return {
          trialId: cell.trial_id,
          status: 'running',
          text: `${String(cell.trials_done)}${separator}${String(cell.trials_total)}`,
        };
      }),
    })),
  };
};
