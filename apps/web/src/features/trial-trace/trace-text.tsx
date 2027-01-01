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
export const Toggle = ({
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

/** A step message, plain or markdown. Over six lines it is cut off, still in the page for find. */
export const Message = ({ text, startsOpen }: { text: Text; startsOpen: boolean }) => {
  const [open, setOpen] = useState(startsOpen);
  const [isLong, setIsLong] = useState(false);
  const toggle = useCallback(() => {
    setOpen((value) => !value);
  }, []);
  const measure = useCallback((node: HTMLDivElement) => {
    const observer = new ResizeObserver(() => {
      const sixLines = 6 * Number(getComputedStyle(node).lineHeight.replace('px', ''));
      setIsLong(node.scrollHeight > sixLines + 1);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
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
export const TextBlock = ({ text, label }: { text: Text; label: string | undefined }) => (
  <>
    {label === undefined ? null : <p className="text-xs text-muted-foreground">{label}</p>}
    <pre className="w-full rounded-md bg-muted-subtle p-4 font-mono text-sm leading-5 wrap-anywhere whitespace-pre-wrap dark:bg-muted/50">
      <code>{text.value}</code>
    </pre>
    <Truncated text={text} />
  </>
);
