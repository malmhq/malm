import { FileTextIcon, PlayIcon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import { RouteTabs } from '#/components/route-tabs';

const tabs = [
  { to: '/executions', label: 'Executions', icon: <PlayIcon aria-hidden /> },
  {
    to: '/evaluations',
    label: 'Evaluations',
    icon: <FileTextIcon aria-hidden />,
  },
] as const;

/** The title, subtitle and Executions | Evaluations tabs shared by both list pages; `children` sits beside the tabs. */
export const EvaluationsPageHeader = ({ children }: { children?: ReactNode }) => (
  <>
    <div>
      <h1 className="text-2xl font-medium">Evaluations</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Executions record each time an evaluation was started. Evaluations define what to test.
      </p>
    </div>
    <div className="flex flex-col gap-6 md:flex-row md:items-center md:gap-3">
      <RouteTabs tabs={tabs} />
      {children}
    </div>
  </>
);
