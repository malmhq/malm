import { useMatchRoute } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';

import { StatusChip } from '#/components/executions/execution-status';
import { TrialPager } from '#/features/trial-detail/trial-pager';
import { TrialTabs } from '#/features/trial-detail/trial-tabs';
import { titleKind } from '#/features/trial-detail/overview';
import type { Cells, ResultTrial } from '#/features/trial-detail/trial-data';

const CompactBar = ({
  executionId,
  trial,
  trials,
  cells,
  onOverview,
}: {
  executionId: string;
  trial: ResultTrial;
  trials: ResultTrial[];
  cells: Cells;
  onOverview: boolean;
}) => (
  <div className="absolute -inset-x-4 md:-inset-x-8">
    <div className="shadow-sticky">
      <div
        className={`flex flex-wrap items-center gap-3 bg-background px-4 py-3 md:rounded-t-xl md:px-8 ${onOverview ? 'justify-between' : ''}`}
      >
        <span className="flex items-center gap-3 text-sm font-medium">
          <StatusChip kind={titleKind(trial, cells)} />
          {trial.scenario_id}
        </span>
        <TrialTabs executionId={executionId} trialId={trial.trial_id} />
        {onOverview ? null : (
          <TrialPager executionId={executionId} trial={trial} trials={trials} cells={cells} />
        )}
      </div>
    </div>
  </div>
);

/**
 * Wraps the page header. Once the header has scrolled out of view, a compact bar with the trial's
 * title and tabs sticks to the top of the page.
 */
export const TrialStickyBar = ({
  executionId,
  trial,
  trials,
  cells,
  children,
}: {
  executionId: string;
  trial: ResultTrial;
  trials: ResultTrial[];
  cells: Cells;
  children: ReactNode;
}) => {
  const [scrolledPast, setScrolledPast] = useState(false);
  // Figma puts the tabs at the right edge on Overview, and right after the title on the other two.
  const onOverview = useMatchRoute()({ to: '/executions/$execution/trials/$trial' }) !== false;
  const watchHeader = useCallback((element: HTMLDivElement) => {
    const observer = new IntersectionObserver(([entry]) => {
      setScrolledPast(entry !== undefined && !entry.isIntersecting);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <>
      <div className="sticky top-0 z-10 -mb-6 h-0">
        {scrolledPast ? (
          <CompactBar
            executionId={executionId}
            trial={trial}
            trials={trials}
            cells={cells}
            onOverview={onOverview}
          />
        ) : null}
      </div>
      <div ref={watchHeader}>{children}</div>
    </>
  );
};
