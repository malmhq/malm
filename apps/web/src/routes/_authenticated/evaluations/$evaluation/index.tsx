import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { ScenariosTab } from '#/features/evaluation-detail/scenarios-tab';
import { useScenarioStatuses } from '#/features/evaluation-detail/scenario-statuses';
import type { Scenario } from '#/features/evaluation-detail/evaluation-data';

const layout = getRouteApi('/_authenticated/evaluations/$evaluation');
const routeApi = getRouteApi('/_authenticated/evaluations/$evaluation/');

const noStatuses = new Map();

const ScenariosWithStatuses = ({
  scenarios,
  executionId,
}: {
  scenarios: Scenario[];
  executionId: string;
}) => {
  const { api, apiAddress, organizationId } = routeApi.useRouteContext();
  const statuses = useScenarioStatuses(api, apiAddress, { orgId: organizationId, executionId });
  return <ScenariosTab scenarios={scenarios} statuses={statuses} />;
};

const EvaluationScenarios = () => {
  const { evaluation, lastExecution } = layout.useLoaderData();
  const { scenarios } = evaluation.config;
  return lastExecution === null ? (
    <ScenariosTab scenarios={scenarios} statuses={noStatuses} />
  ) : (
    <ScenariosWithStatuses executionId={lastExecution.id} scenarios={scenarios} />
  );
};

export const Route = createFileRoute('/_authenticated/evaluations/$evaluation/')({
  component: EvaluationScenarios,
});
