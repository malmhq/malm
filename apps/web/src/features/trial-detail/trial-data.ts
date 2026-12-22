import type { QueryClient } from '@tanstack/react-query';
import { useSuspenseQuery } from '@tanstack/react-query';

import { agentKey } from '#/features/execution-detail/grid';
import { formatDuration } from '#/lib/format';
import type { ExecutionParams } from '#/lib/execution-queries';
import { executionQueries } from '#/lib/execution-queries';
import type { createApiClient } from '#/lib/api-client';
import type { components } from '#/lib/api-schema.gen';

export type Check = NonNullable<ResultTrial['checks']>[number];
type Verdict = Check['verdict'];
export const verdictOrder: Verdict[] = ['failed', 'ungradable', 'pending', 'passed'];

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

export const trialDuration = (trial: ResultTrial) =>
  trial.started_at === undefined || trial.finished_at === undefined
    ? null
    : formatDuration(Date.parse(trial.finished_at) - Date.parse(trial.started_at));

/** The repetitions of this trial: same scenario, same agent. */
export const repetitionsOf = (trial: ResultTrial, trials: ResultTrial[]) =>
  trials.filter(
    (other) => other.scenario_id === trial.scenario_id && agentKey(other) === agentKey(trial),
  );
