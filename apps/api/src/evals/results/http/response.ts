import { sql } from 'drizzle-orm';
import {
  cellKey,
  executionResultsResponseSchema,
  median,
  trialCounts,
  type EvaluationResultsArtifact,
  type TrialFacts,
} from '@malm/eval-contracts';
import { trialFactsRowSchema } from './response.schema.ts';
import type { Transaction } from '../../../database/connection.ts';

type Trial = EvaluationResultsArtifact['execution']['trials'][number];

const factsKey = ({ trial_id, attempt }: { trial_id: string; attempt: number }) =>
  `${trial_id}/${String(attempt)}`;

/** The saved facts of every attempt that has them, by trial and attempt. */
export const readTrialFacts = async (client: Transaction, org: string, execution: string) => {
  const { rows } = await client.execute(
    sql`SELECT trial_id,attempt,facts FROM malm.attempts
      WHERE org_id=${org} AND execution_id=${execution} AND facts IS NOT NULL`,
  );
  return new Map(
    rows.map((row) => {
      const parsed = trialFactsRowSchema.parse(row);
      return [factsKey(parsed), parsed.facts] as const;
    }),
  );
};

const metrics = ['cost_usd', 'turns', 'actions', 'duration_ms'] as const;
type Metrics = Record<(typeof metrics)[number], number | null>;

const eachMetric = (value: (metric: keyof Metrics) => number | null): Metrics => ({
  cost_usd: value('cost_usd'),
  turns: value('turns'),
  actions: value('actions'),
  duration_ms: value('duration_ms'),
});

/** Over known values only, the trial itself included; fewer than two known values: null. */
const compare = (own: TrialFacts, peers: TrialFacts[]) => {
  const medians = eachMetric((metric) => {
    const known = peers.flatMap((facts) => facts[metric] ?? []);
    return known.length < 2 ? null : median(known);
  });
  const median_deltas = eachMetric((metric) => {
    const value = own[metric];
    const middle = medians[metric];
    return value === null || middle === null ? null : value - middle;
  });
  return { facts: own, medians, median_deltas };
};

const durationBetween = (from: string | undefined, to: string | undefined) =>
  from === undefined || to === undefined ? null : Math.max(0, Date.parse(to) - Date.parse(from));

const responseTrials = (trials: Trial[], facts: ReadonlyMap<string, TrialFacts>) => {
  const groups = Map.groupBy(trials, cellKey);
  return trials.map((trial) => {
    const own = facts.get(factsKey(trial));
    const peers = (groups.get(cellKey(trial)) ?? []).flatMap(
      (peer) => facts.get(factsKey(peer)) ?? [],
    );
    return {
      ...trial,
      duration_ms: durationBetween(trial.started_at, trial.finished_at),
      ...(own ? compare(own, peers) : {}),
    };
  });
};

/** The stored results document plus everything the server works out from it. */
export const toResultsResponse = (
  document: EvaluationResultsArtifact,
  facts: ReadonlyMap<string, TrialFacts>,
) => {
  const { execution, generated_at } = document;
  const cells = [...Map.groupBy(execution.trials, cellKey).values()].flatMap((trials) => {
    const [first] = trials;
    if (!first) {
      return [];
    }
    const { scenario_id, coding_agent, model, auth_method } = first;
    return { scenario_id, coding_agent, model, auth_method, ...trialCounts(trials) };
  });
  return executionResultsResponseSchema.parse({
    ...document,
    execution: {
      ...execution,
      trials: responseTrials(execution.trials, facts),
      scenarios: execution.scenarios.map((scenario) => ({
        ...scenario,
        status: trialCounts(execution.trials.filter((trial) => trial.scenario_id === scenario.id))
          .status,
      })),
      cells,
      cells_passed: cells.filter((cell) => cell.status === 'passed').length,
      duration_ms: durationBetween(execution.created_at, execution.finished_at ?? generated_at),
    },
  });
};
