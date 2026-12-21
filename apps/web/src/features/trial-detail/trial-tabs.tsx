import { useMemo } from 'react';

import { ChatText, ListBullets, TreeStructure } from '@phosphor-icons/react';
import { RouteTabs } from '#/components/route-tabs';

export const TrialTabs = ({ executionId, trialId }: { executionId: string; trialId: string }) => {
  const tabs = useMemo(() => {
    const params = { execution: executionId, trial: trialId };
    return [
      {
        to: '/executions/$execution/trials/$trial',
        params,
        exact: true,
        label: 'Overview',
        icon: <ListBullets />,
      },
      {
        to: '/executions/$execution/trials/$trial/reviews',
        params,
        label: 'Reviews',
        icon: <ChatText />,
      },
      {
        to: '/executions/$execution/trials/$trial/trace',
        params,
        label: 'Trace',
        icon: <TreeStructure />,
      },
    ] as const;
  }, [executionId, trialId]);
  return <RouteTabs tabs={tabs} />;
};
