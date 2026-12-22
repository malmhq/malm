import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { useTrialData } from '#/features/trial-detail/trial-data';
import { TrialReviews } from '#/features/trial-reviews/trial-reviews';

const routeApi = getRouteApi('/_authenticated/executions/$execution/trials/$trial/reviews');

const Reviews = () => {
  const { execution: executionId, trial: trialId } = routeApi.useParams();
  const { api, organizationId: orgId } = routeApi.useRouteContext();
  const { results } = useTrialData(api, { orgId, executionId });
  const trial = results.execution.trials.find((item) => item.trial_id === trialId);
  // The parent layout already shows "Trial not found".
  return trial === undefined ? null : (
    <TrialReviews judging={trial.judging?.status} reviews={trial.reviews} />
  );
};

export const Route = createFileRoute('/_authenticated/executions/$execution/trials/$trial/reviews')(
  { component: Reviews },
);
