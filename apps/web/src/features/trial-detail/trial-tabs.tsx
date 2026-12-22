import { useMemo } from 'react';

import { ChatTextIcon, ListBulletsIcon, TreeStructureIcon } from '@phosphor-icons/react';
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
        icon: <ListBulletsIcon />,
      },
      {
        to: '/executions/$execution/trials/$trial/reviews',
        params,
        label: 'Reviews',
        icon: <ChatTextIcon />,
      },
      {
        to: '/executions/$execution/trials/$trial/trace',
        params,
        label: 'Trace',
        icon: <TreeStructureIcon />,
      },
    ] as const;
  }, [executionId, trialId]);
  return <RouteTabs tabs={tabs} />;
};
