import { createFileRoute, getRouteApi } from '@tanstack/react-router';
import { z } from 'zod';

import { useTrialData } from '#/features/trial-detail/trial-data';
import type { Check } from '#/features/trial-detail/trial-data';
import { TrialTrace } from '#/features/trial-trace/trial-trace';

const dropValue = (): undefined => globalThis.undefined;
const noChecks: Check[] = [];

const routeApi = getRouteApi('/_authenticated/executions/$execution/trials/$trial/trace');

const TraceRoute = () => {
  const { execution, trial } = routeApi.useParams();
  const { api, organizationId } = routeApi.useRouteContext();
  const { step, check } = routeApi.useSearch();
  const { results } = useTrialData(api, {
    orgId: organizationId,
    executionId: execution,
  });
  const current = results.execution.trials.find((item) => item.trial_id === trial);
  if (current === undefined) {
    return null;
  }
  return (
    <TrialTrace
      organizationId={organizationId}
      executionId={execution}
      trialId={trial}
      agent={current.coding_agent}
      trialNumber={current.repetition}
      checks={current.checks ?? noChecks}
      selectedStep={step}
      selectedCheck={check}
    />
  );
};

export const Route = createFileRoute('/_authenticated/executions/$execution/trials/$trial/trace')({
  // The step "View in trace" opens. A bad bookmark drops it instead of failing the page.
  validateSearch: z.object({
    step: z.number().int().optional().catch(dropValue),
    check: z.string().optional().catch(dropValue),
  }),
  component: TraceRoute,
});
