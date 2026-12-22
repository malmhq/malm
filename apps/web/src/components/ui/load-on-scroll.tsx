import { useCallback } from 'react';

/**
 * Put it after a list that has another page: it calls `onReach` as the end of the list comes into
 * view, also when the first page leaves the screen unfilled. Unmount it while a page loads.
 * With `retry`, after a failed load, it waits until the end has left the view and come back.
 */
export const LoadOnScroll = ({
  onReach,
  retry = false,
}: {
  onReach: () => void;
  retry?: boolean;
}) => {
  const watch = useCallback(
    (node: HTMLDivElement) => {
      let armed = !retry;
      const observer = new IntersectionObserver((entries) => {
        const visible = entries.at(-1)?.isIntersecting === true;
        if (visible && armed) {
          onReach();
        }
        armed ||= !visible;
      });
      observer.observe(node);
      return () => {
        observer.disconnect();
      };
    },
    [onReach, retry],
  );
  // It reaches 192px above the end without taking space, so the page is asked for early.
  return <div aria-hidden className="pointer-events-none -mt-48 h-48" ref={watch} />;
};
