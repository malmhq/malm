import type { QueryClient } from '@tanstack/react-query';
import { useSuspenseQuery } from '@tanstack/react-query';

import { formatDuration } from '#/lib/format';
import type { ExecutionParams } from '#/lib/execution-queries';
import { executionQueries } from '#/lib/execution-queries';
import type { createApiClient } from '#/lib/api-client';
import type { components } from '#/lib/api-schema.gen';

type Verdict = 'failed' | 'ungradable' | 'pending' | 'passed';
export const verdictOrder: Verdict[] = ['failed', 'ungradable', 'pending', 'passed'];

export interface Check {
  id: string;
  name: string;
  limit: string | null;
  verdict: Verdict;
  explanation: string | null;
}

type Results = components['schemas']['executionResultsResponse']['execution'];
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

/** Each requirement in the evaluation config for the trial's scenario, joined with the trial's finding. */
export const checksOf = (
  trial: ResultTrial,
  scenarios: components['schemas']['execution']['config_snapshot']['scenarios'],
): Check[] => {
  const requirements = scenarios.find(({ id }) => id === trial.scenario_id)?.requirements ?? [];
  const known = new Set(requirements.map(({ id }) => id));
  const named = requirements.map((requirement): [string, string, string | null] => [
    requirement.id,
    requirement.description ?? requirement.id,
    requirement.kind === 'call-limit' ? `Up to ${String(requirement.max_calls)} calls` : null,
  ]);
  const unknown = trial.findings
    .filter(({ requirement_id }) => !known.has(requirement_id))
    .map(({ requirement_id }): [string, string, null] => [requirement_id, requirement_id, null]);
  return [...named, ...unknown].map(([id, name, limit]) => {
    const finding = trial.findings.find(({ requirement_id }) => requirement_id === id);
    return {
      id,
      name,
      limit,
      verdict: finding === undefined ? 'pending' : verdicts[finding.verdict],
      explanation: finding?.explanation ?? null,
    };
  });
};

export const trialDuration = (trial: ResultTrial) =>
  trial.started_at === undefined || trial.finished_at === undefined
    ? null
    : formatDuration(Date.parse(trial.finished_at) - Date.parse(trial.started_at));
