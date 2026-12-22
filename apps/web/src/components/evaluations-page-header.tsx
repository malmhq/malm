import { FileTextIcon, PlayIcon } from '@phosphor-icons/react';
import { useCallback, useState } from 'react';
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

/**
 * The title, subtitle and Executions | Evaluations tabs shared by both list pages; `children` sits
 * beside the tabs. With `sticky`, that row stays at the top on desktop, with a shadow once the title
 * has scrolled away.
 */
export const EvaluationsPageHeader = ({
  children,
  sticky = false,
}: {
  children?: ReactNode;
  sticky?: boolean;
}) => {
  const [scrolledPast, setScrolledPast] = useState(false);
  const watchTitle = useCallback((node: HTMLDivElement) => {
    const observer = new IntersectionObserver((entries) => {
      setScrolledPast(entries.at(-1)?.isIntersecting === false);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, []);
  // The negative margins cancel the padding, so the row does not move when it is not stuck.
  const stuck = sticky
    ? `md:sticky md:top-0 md:z-10 md:-mx-8 md:-my-3 md:bg-background md:px-8 md:py-3 ${scrolledPast ? 'md:shadow-sticky' : ''}`
    : '';
  return (
    <>
      <div ref={watchTitle}>
        <h1 className="text-2xl font-medium">Evaluations</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Executions record each time an evaluation was started. Evaluations define what to test.
        </p>
      </div>
      <div className={`flex flex-col gap-6 md:flex-row md:items-center md:gap-3 ${stuck}`}>
        <RouteTabs tabs={tabs} />
        {children}
      </div>
    </>
  );
};
