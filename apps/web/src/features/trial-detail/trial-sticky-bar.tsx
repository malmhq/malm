import { StatusMark } from '@malmhq/design-system';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';

import { resultMarks } from '#/components/executions/execution-status';
import { TrialTabs } from '#/features/trial-detail/trial-tabs';
import type { ResultTrial } from '#/features/trial-detail/trial-data';

/**
 * Wraps the page header. Once the header has scrolled out of view, a compact bar with the trial's
 * title and tabs sticks to the top of the page.
 */
export const TrialStickyBar = ({
  executionId,
  trial,
  children,
}: {
  executionId: string;
  trial: ResultTrial;
  children: ReactNode;
}) => {
  const [scrolledPast, setScrolledPast] = useState(false);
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
      <div className="sticky top-0 z-10 -mb-6 h-0 md:top-2">
        {scrolledPast ? (
          <div className="absolute -inset-x-4 md:-inset-x-8">
            <div className="shadow-sticky">
              <div className="flex items-center justify-between gap-3 bg-background px-4 py-3 md:rounded-t-xl md:px-8">
                <span className="flex items-center gap-3 text-sm font-medium">
                  <StatusMark status={resultMarks[trial.result]} size={20} />
                  {trial.scenario_id}
                </span>
                <TrialTabs executionId={executionId} trialId={trial.trial_id} />
              </div>
            </div>
          </div>
        ) : null}
      </div>
      <div ref={watchHeader}>{children}</div>
    </>
  );
};
