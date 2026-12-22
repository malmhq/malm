import { useCallback } from 'react';

/**
 * Put it after a list that has another page: it calls `onReach` as the end of the list comes into
 * view, also when the first page leaves the screen unfilled. Unmount it while a page loads.
 */
export const LoadOnScroll = ({ onReach }: { onReach: () => void }) => {
  const watch = useCallback(
    (node: HTMLDivElement) => {
      const observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onReach();
        }
      });
      observer.observe(node);
      return () => {
        observer.disconnect();
      };
    },
    [onReach],
  );
  // It reaches 192px above the end without taking space, so the page is asked for early.
  return <div aria-hidden className="pointer-events-none -mt-48 h-48" ref={watch} />;
};
