import { useMemo } from 'react';

import { RouteTabs } from '#/components/route-tabs';

export const TrialTabs = ({ executionId, trialId }: { executionId: string; trialId: string }) => {
  const tabs = useMemo(() => {
    const params = { execution: executionId, trial: trialId };
    return [
      { to: '/executions/$execution/trials/$trial', params, exact: true, label: 'Overview' },
      { to: '/executions/$execution/trials/$trial/reviews', params, label: 'Reviews' },
      { to: '/executions/$execution/trials/$trial/trace', params, label: 'Trace' },
    ] as const;
  }, [executionId, trialId]);
  return <RouteTabs tabs={tabs} />;
};
