import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { TrialReviews } from '#/features/trial-reviews/trial-reviews';
import { executionQueries } from '#/lib/execution-queries';

const Reviews = () => {
  const { execution, trial: trialId } = Route.useParams();
  const { api, organizationId } = Route.useRouteContext();
  const { data } = useSuspenseQuery(
    executionQueries(api, { orgId: organizationId, executionId: execution }).results,
  );
  const trial = data.execution.trials.find((candidate) => candidate.trial_id === trialId);
  if (!trial) {
    return <p role="alert">This trial is not in the execution's results.</p>;
  }
  return <TrialReviews reviews={trial.reviews} />;
};

export const Route = createFileRoute('/_authenticated/executions/$execution/trials/$trial/reviews')(
  {
    loader: ({ context, params }) =>
      context.queryClient.ensureQueryData(
        executionQueries(context.api, {
          orgId: context.organizationId,
          executionId: params.execution,
        }).results,
      ),
    component: Reviews,
  },
);
