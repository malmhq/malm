/* eslint-disable eslint-js/no-restricted-syntax -- design system 0.4.0 has no anchored popover; remove with 0.5.0. */
import { useCallback, useId } from 'react';
import type { MouseEvent, ReactNode } from 'react';

const gap = 8;
const edge = 8;

/** Shows the popover beside the anchor of the button, its top 8px above the anchor's top (Figma). */
const placeBeside = (element: HTMLElement, trigger: HTMLElement) => {
  const button = trigger.getBoundingClientRect();
  const anchor = trigger.closest('[data-popover-anchor]')?.getBoundingClientRect() ?? button;
  element.showPopover();
  const { width, height } = element.getBoundingClientRect();
  const right = anchor.right + gap;
  const left = right + width > innerWidth ? anchor.left - gap - width : right;
  const top = anchor.top - gap;
  element.style.left = `${String(Math.max(edge, left))}px`;
  element.style.top = `${String(Math.min(Math.max(edge, top), innerHeight - height - edge))}px`;
};

/**
 * A panel in the top layer, opened by a button. It sits beside the nearest `data-popover-anchor`
 * ancestor of the button (the button when there is none), its top just above, and flips to the
 * other side or slides to stay on screen. The browser handles Escape and clicks outside; the
 * content closes it with a button that has `popoverTarget={id}` and `popoverTargetAction="hide"`.
 */
export const AnchoredPopover = ({
  trigger,
  triggerLabel,
  children,
}: {
  trigger: ReactNode;
  triggerLabel: string;
  children: (id: string) => ReactNode;
}) => {
  const id = useId();
  const open = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const element = document.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
      if (element === null) {
        return;
      }
      placeBeside(element, event.currentTarget);
    },
    [id],
  );
  return (
    <>
      <button
        aria-label={triggerLabel}
        className="flex min-w-24 flex-1 items-center gap-1 text-left"
        onClick={open}
        type="button"
      >
        {trigger}
      </button>
      <dialog
        aria-label={triggerLabel}
        className="fixed m-0 w-95 rounded-md border border-border bg-popover p-3 text-popover-foreground shadow-md"
        id={id}
        popover="auto"
      >
        {children(id)}
      </dialog>
    </>
  );
};
