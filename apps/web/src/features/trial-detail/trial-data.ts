import type { QueryClient } from '@tanstack/react-query';
import { useSuspenseQuery } from '@tanstack/react-query';

import { passedKind, pendingKind } from '#/components/executions/execution-status';
import { agentKey } from '#/features/execution-detail/grid';
import { formatDuration } from '#/lib/format';
import type { ExecutionParams } from '#/lib/execution-queries';
import { executionQueries } from '#/lib/execution-queries';
import type { createApiClient } from '#/lib/api-client';
import type { components } from '#/lib/api-schema.gen';

type Verdict = 'failed' | 'ungradable' | 'pending' | 'passed';
export const verdictOrder: Verdict[] = ['failed', 'ungradable', 'pending', 'passed'];

export interface Check {
  id: string;
  kind: 'Requirement' | 'Expectation';
  /** What the check asks for: the requirement description or the expectation text. */
  description: string | null;
  verdict: Verdict;
  explanation: string | null;
}

type Results = components['schemas']['executionResultsResponse']['execution'];
export type ExecutionConfig = components['schemas']['execution']['config_snapshot'];
export type ResultTrial = Results['trials'][number];

/** Route loaders call this so the components below read ready data. */
export const loadTrialData = async (
  queryClient: QueryClient,
  api: ReturnType<typeof createApiClient>,
  params: ExecutionParams,
) => {
  const queries = executionQueries(api, params);
  return await Promise.all([
    queryClient.query({ ...queries.results, staleTime: 'static' }),
    queryClient.query({ ...queries.execution, staleTime: 'static' }),
  ]);
};

export const useTrialData = (api: ReturnType<typeof createApiClient>, params: ExecutionParams) => {
  const queries = executionQueries(api, params);
  return {
    results: useSuspenseQuery(queries.results).data,
    execution: useSuspenseQuery(queries.execution).data,
  };
};

const verdicts: Record<'pass' | 'fail' | 'ungradable' | 'error', Verdict> = {
  pass: 'passed',
  fail: 'failed',
  ungradable: 'ungradable',
  error: 'ungradable',
};

type Scenarios = components['schemas']['execution']['config_snapshot']['scenarios'];

const reviewVerdicts: Record<ResultTrial['reviews'][number]['grade'], Verdict> = {
  passed: 'passed',
  failed: 'failed',
  ungradable: 'ungradable',
  pending: 'pending',
  error: 'ungradable',
};

/** The trial scenario's requirements joined with its findings, then its expectations joined with its reviews. */
export const checksOf = (trial: ResultTrial, scenarios: Scenarios): Check[] => {
  const scenario = scenarios.find(({ id }) => id === trial.scenario_id);
  const requirements = scenario?.requirements ?? [];
  const known = new Set(requirements.map(({ id }) => id));
  const requirementIds = [
    ...requirements.map(({ id }) => id),
    ...trial.findings.map(({ requirement_id }) => requirement_id).filter((id) => !known.has(id)),
  ];
  const expectations = scenario?.expectations ?? [];
  const expectationIds = [
    ...expectations.map(({ id }) => id),
    ...trial.reviews
      .map(({ expectation_id }) => expectation_id)
      .filter((id) => !expectations.some((expectation) => expectation.id === id)),
  ];
  return [
    ...requirementIds.map((id): Check => {
      const finding = trial.findings.find(({ requirement_id }) => requirement_id === id);
      return {
        id,
        kind: 'Requirement',
        description: requirements.find((requirement) => requirement.id === id)?.description ?? null,
        verdict: finding === undefined ? 'pending' : verdicts[finding.verdict],
        explanation: finding?.explanation ?? null,
      };
    }),
    ...expectationIds.map((id): Check => {
      const review = trial.reviews.find(({ expectation_id }) => expectation_id === id);
      return {
        id,
        kind: 'Expectation',
        description: expectations.find((expectation) => expectation.id === id)?.text ?? null,
        verdict: review === undefined ? 'pending' : reviewVerdicts[review.grade],
        explanation: review?.explanation ?? null,
      };
    }),
  ];
};

export const trialDuration = (trial: ResultTrial) =>
  trial.started_at === undefined || trial.finished_at === undefined
    ? null
    : formatDuration(Date.parse(trial.finished_at) - Date.parse(trial.started_at));

/** The repetitions of this trial: same scenario, same agent. */
export const repetitionsOf = (trial: ResultTrial, trials: ResultTrial[]) =>
  trials.filter(
    (other) => other.scenario_id === trial.scenario_id && agentKey(other) === agentKey(trial),
  );

/** The mark beside the trial's title: a review still to come, else how many repetitions passed. */
export const titleKind = (trial: ResultTrial, trials: ResultTrial[]) => {
  if (trial.grade_status === 'pending') {
    return pendingKind(trial.judging?.status);
  }
  const repetitions = repetitionsOf(trial, trials);
  return passedKind(
    repetitions.filter(({ result }) => result === 'passed').length,
    repetitions.length,
  );
};
