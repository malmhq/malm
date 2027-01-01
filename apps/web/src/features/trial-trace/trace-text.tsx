import { Button, MarkdownRenderer } from '@malmhq/design-system';
import { CaretDownIcon, CaretUpIcon } from '@phosphor-icons/react';
import type { MouseEvent } from 'react';
import { useCallback, useState } from 'react';
import { flushSync } from 'react-dom';

import type { components } from '#/lib/api-schema.gen';

export type Text = NonNullable<
  components['schemas']['executionTraceResponse']['steps'][number]['message']
>;

/** Opens and closes the content above it. */
const Toggle = ({
  open,
  label,
  onToggle,
}: {
  open: boolean;
  label: string;
  onToggle: () => void;
}) => {
  const toggle = useCallback(
    ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
      flushSync(onToggle);
      if (open) {
        // Closing long content would otherwise leave the reader far down the trace.
        currentTarget.scrollIntoView({ block: 'nearest' });
      }
    },
    [onToggle, open],
  );
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-expanded={open}
      onClick={toggle}
      className="scroll-mt-24"
    >
      {label}
      {open ? <CaretUpIcon aria-hidden /> : <CaretDownIcon aria-hidden />}
    </Button>
  );
};

const Truncated = ({ text }: { text: Text }) =>
  text.truncated ? <p className="text-xs text-muted-foreground">Truncated</p> : null;

/** What the Tab key would reach in the cut-off part: links, and boxes that scroll sideways. */
const hiddenStops = (node: HTMLDivElement) => {
  if (node.scrollHeight <= node.clientHeight) {
    return [];
  }
  const end = node.getBoundingClientRect().top - node.scrollTop + node.clientHeight;
  return [...node.querySelectorAll<HTMLElement>('*')].filter(
    (element) =>
      (element.tabIndex >= 0 || element.scrollWidth > element.clientWidth) &&
      element.getBoundingClientRect().bottom > end,
  );
};

/** Whether a message is over six lines. While it is closed, the Tab key skips what it hides. */
const useIsLong = (open: boolean) => {
  const [isLong, setIsLong] = useState(false);
  const measure = useCallback(
    (node: HTMLDivElement) => {
      let skipped: HTMLElement[] = [];
      const restore = () => {
        for (const element of skipped) {
          element.removeAttribute('tabindex');
        }
      };
      const update = () => {
        const sixLines = 6 * Number(getComputedStyle(node).lineHeight.replace('px', ''));
        setIsLong(node.scrollHeight > sixLines + 1);
        restore();
        skipped = open ? [] : hiddenStops(node);
        for (const element of skipped) {
          element.tabIndex = -1;
        }
      };
      // Before the first paint, so that the button is there when a link scrolls to its step.
      update();
      const observer = new ResizeObserver(update);
      observer.observe(node);
      return () => {
        observer.disconnect();
        restore();
      };
    },
    [open],
  );
  return { isLong, measure };
};

/** A step message, plain or markdown. Over six lines it is cut off, still in the page for find. */
export const Message = ({ text, startsOpen }: { text: Text; startsOpen: boolean }) => {
  const [open, setOpen] = useState(startsOpen);
  const { isLong, measure } = useIsLong(open);
  const toggle = useCallback(() => {
    setOpen((value) => !value);
  }, []);
  return (
    <>
      <div
        ref={measure}
        data-message
        className={`w-full text-sm text-muted-foreground ${open ? '' : 'max-h-30 overflow-hidden'}`}
      >
        {text.kind === 'markdown' ? (
          <MarkdownRenderer size="sm">{text.value}</MarkdownRenderer>
        ) : (
          <p className="wrap-anywhere whitespace-pre-wrap">{text.value}</p>
        )}
      </div>
      {isLong ? (
        <Toggle open={open} label={open ? 'Show less' : 'Show more'} onToggle={toggle} />
      ) : null}
      <Truncated text={text} />
    </>
  );
};

/** What a tool call was given or gave back, in a code block. */
const TextBlock = ({ text, label }: { text: Text; label: string | undefined }) => (
  <>
    {label === undefined ? null : <p className="text-xs text-muted-foreground">{label}</p>}
    <pre className="w-full rounded-md bg-muted-subtle p-4 font-mono text-sm leading-5 wrap-anywhere whitespace-pre-wrap dark:bg-muted/50">
      <code>{text.value}</code>
    </pre>
    <Truncated text={text} />
  </>
);

/** A tool call's input and output when open, else its first output line. */
export const ToolContent = ({
  entry: { input, response, summary },
  open,
  onToggle,
}: {
  entry: { input?: Text; response?: Text; summary?: string };
  open: boolean;
  onToggle: () => void;
}) => {
  if (input === undefined && response === undefined) {
    return null;
  }
  const hasBoth = input !== undefined && response !== undefined;
  const content = response === undefined ? 'input' : 'response';
  return (
    <>
      {open && input !== undefined ? (
        <TextBlock text={input} label={hasBoth ? 'Input' : undefined} />
      ) : null}
      {open && response !== undefined ? (
        <TextBlock text={response} label={hasBoth ? 'Output' : undefined} />
      ) : null}
      {!open && summary !== undefined ? (
        <p className="line-clamp-2 font-mono text-xs wrap-anywhere text-muted-foreground md:line-clamp-1">
          {summary}
        </p>
      ) : null}
      <Toggle open={open} label={`${open ? 'Hide' : 'Show'} ${content}`} onToggle={onToggle} />
    </>
  );
};
