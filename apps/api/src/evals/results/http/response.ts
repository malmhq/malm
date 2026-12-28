import { sql } from 'drizzle-orm';
import {
  cellKey,
  durationBetween,
  executionResultsResponseSchema,
  median,
  trialCounts,
  type EvaluationResultsArtifact,
  type TrialFacts,
} from '@malm/eval-contracts';
import { claimTimesRowSchema, trialFactsRowSchema } from './response.schema.ts';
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

type ClaimTimes = { claimed_at: string | null; review_claimed_at: string | null };

/** When the controller took a slot for each attempt, and for its review when the run started it. */
export const readClaimTimes = async (client: Transaction, org: string, execution: string) => {
  const { rows } = await client.execute(
    sql`SELECT a.trial_id,a.attempt,
        to_char(a.claimed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS claimed_at,
        (SELECT to_char(t.claimed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          FROM malm.trial_actions t
          JOIN malm.execution_requests r ON r.org_id=t.org_id AND r.id=t.request_id
          WHERE t.org_id=a.org_id AND t.execution_id=a.execution_id AND t.trial_id=a.trial_id
            AND t.attempt=a.attempt
            -- A finished manual review is the one shown, and it records no claim.
            AND (r.kind IN ('submit','rerun') OR (t.kind='review' AND t.state IN ('verified','failed')))
          ORDER BY (r.request->>'action_revision')::integer DESC LIMIT 1) AS review_claimed_at
      FROM malm.attempts a WHERE a.org_id=${org} AND a.execution_id=${execution}`,
  );
  return new Map(
    rows.map((row) => {
      const parsed = claimTimesRowSchema.parse(row);
      return [factsKey(parsed), parsed] as const;
    }),
  );
};

const withClaimTimes = (trial: Trial, times: ClaimTimes | undefined) => ({
  ...(times?.claimed_at ? { claimed_at: times.claimed_at } : {}),
  ...(trial.judging && times?.review_claimed_at
    ? { judging: { ...trial.judging, claimed_at: times.review_claimed_at } }
    : {}),
});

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

const responseTrials = (
  trials: Trial[],
  {
    facts,
    claims,
  }: { facts: ReadonlyMap<string, TrialFacts>; claims: ReadonlyMap<string, ClaimTimes> },
) => {
  const groups = Map.groupBy(trials, cellKey);
  return trials.map((trial) => {
    const own = facts.get(factsKey(trial));
    const peers = (groups.get(cellKey(trial)) ?? []).flatMap(
      (peer) => facts.get(factsKey(peer)) ?? [],
    );
    return {
      ...trial,
      ...withClaimTimes(trial, claims.get(factsKey(trial))),
      duration_ms: durationBetween(trial.started_at, trial.finished_at),
      ...(own ? compare(own, peers) : {}),
    };
  });
};

/** The stored results document plus everything the server works out from it. */
export const toResultsResponse = (
  document: EvaluationResultsArtifact,
  {
    facts,
    claims = new Map(),
    p50_duration_ms,
  }: {
    facts: ReadonlyMap<string, TrialFacts>;
    claims?: ReadonlyMap<string, ClaimTimes>;
    p50_duration_ms?: number | null;
  },
) => {
  const { execution } = document;
  const cells = [...Map.groupBy(execution.trials, cellKey).values()].flatMap((trials) => {
    const [first] = trials;
    if (!first) {
      return [];
    }
    const { scenario_id, coding_agent, model, host, auth_method } = first;
    return { scenario_id, coding_agent, model, host, auth_method, ...trialCounts(trials) };
  });
  return executionResultsResponseSchema.parse({
    ...document,
    execution: {
      ...execution,
      trials: responseTrials(execution.trials, { facts, claims }),
      scenarios: execution.scenarios.map((scenario) => ({
        ...scenario,
        status: trialCounts(execution.trials.filter((trial) => trial.scenario_id === scenario.id))
          .status,
      })),
      cells,
      ...(p50_duration_ms === undefined ? {} : { p50_duration_ms }),
    },
  });
};
