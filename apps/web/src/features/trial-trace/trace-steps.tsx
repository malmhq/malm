import { Button, MarkdownRenderer } from '@malmhq/design-system';
import { ArrowClockwiseIcon, CaretDownIcon, WarningCircleIcon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { useCallback, useState } from 'react';

import type { components } from '#/lib/api-schema.gen';

type Text = NonNullable<
  components['schemas']['executionTraceResponse']['steps'][number]['message']
>;

/** A step message: plain muted text, or markdown. */
const Message = ({ text }: { text: Text }) => (
  <>
    {text.kind === 'markdown' ? (
      <MarkdownRenderer size="sm">{text.value}</MarkdownRenderer>
    ) : (
      <p className="text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
        {text.value}
      </p>
    )}
    {text.truncated ? <p className="text-xs text-muted-foreground">Truncated</p> : null}
  </>
);

/** A tool response in a code block. */
const TextBlock = ({ text }: { text: Text }) => (
  <>
    <pre className="w-full rounded-md bg-muted-subtle p-4 font-mono text-sm leading-5 wrap-anywhere whitespace-pre-wrap dark:bg-muted/50">
      <code>{text.value}</code>
    </pre>
    {text.truncated ? <p className="text-xs text-muted-foreground">Truncated</p> : null}
  </>
);

export interface Entry {
  key: string;
  time: string | undefined;
  icon: ReactNode;
  title: ReactNode;
  summary?: string;
  body?: Text;
  /** The full tool output; shown, with the row highlighted, only for the current step. */
  response?: Text;
}

const Tick = ({
  current,
  index,
  onSelect,
}: {
  current: boolean;
  index: number;
  onSelect: (index: number) => void;
}) => {
  const select = useCallback(() => {
    onSelect(index);
  }, [index, onSelect]);
  return (
    // The icon size carries no padding; the span draws the bar.
    <Button
      type="button"
      aria-label={`Go to step ${String(index + 1)}`}
      aria-current={current}
      onClick={select}
      size="icon-xs"
      variant="link"
      className={`relative h-0.5 shrink after:absolute after:-inset-y-1.5 after:-right-2 after:-left-2 ${current ? 'w-3.5' : 'w-2.5'}`}
    >
      <span
        className={`size-full rounded-xs ${current ? 'bg-foreground' : 'bg-muted-foreground/30'}`}
      />
    </Button>
  );
};

const RowContent = ({
  entry,
  open,
  onSelect,
  time,
}: {
  entry: Entry;
  open: boolean;
  onSelect: () => void;
  time: ReactNode;
}) => (
  <div className={`flex min-w-0 flex-1 flex-col items-start ${open ? 'gap-2' : 'gap-1'}`}>
    <div className="flex w-full items-center justify-between gap-3">
      <p className="min-w-0 flex-1 text-sm font-medium wrap-anywhere wrap-anywhere">
        {entry.title}
      </p>
      <span className="flex md:hidden">{time}</span>
    </div>
    {entry.body === undefined ? null : <Message text={entry.body} />}
    {open && entry.response !== undefined ? <TextBlock text={entry.response} /> : null}
    {!open && entry.summary !== undefined ? (
      <p className="font-mono text-xs wrap-anywhere text-muted-foreground">{entry.summary}</p>
    ) : null}
    {!open && entry.response !== undefined ? (
      <Button variant="ghost" size="sm" onClick={onSelect}>
        Show response
        <CaretDownIcon aria-hidden />
      </Button>
    ) : null}
  </div>
);

const Row = ({
  entry,
  index,
  current,
  last,
  onSelect,
}: {
  entry: Entry;
  index: number;
  current: boolean;
  last: boolean;
  onSelect: (index: number) => void;
}) => {
  const select = useCallback(() => {
    onSelect(index);
  }, [index, onSelect]);
  const open = current && entry.response !== undefined;
  const time = (
    <span className="font-mono text-xs whitespace-nowrap text-muted-foreground">{entry.time}</span>
  );
  return (
    <li
      id={`step-${String(index)}`}
      aria-current={current}
      className={`flex scroll-mt-24 items-start gap-3 rounded-lg py-3 pr-3 pl-2 ${current ? 'bg-muted/50' : ''}`}
    >
      <div className="hidden h-5 items-center md:flex">{time}</div>
      <div className="flex w-4 flex-none flex-col items-center gap-1 self-stretch pt-0.5 text-muted-foreground">
        {entry.icon}
        {last ? null : <div className="w-px flex-1 bg-muted-foreground/30" />}
      </div>
      <RowContent entry={entry} open={open} onSelect={select} time={time} />
    </li>
  );
};

export const Steps = ({ entries }: { entries: Entry[] }) => {
  // The last step with a response starts as the current one, as in the design.
  const [current, setCurrent] = useState(() =>
    Math.max(
      0,
      entries.findLastIndex((entry) => entry.response !== undefined),
    ),
  );
  const select = useCallback((index: number) => {
    setCurrent(index);
    document.querySelector(`#step-${String(index)}`)?.scrollIntoView({ block: 'start' });
  }, []);
  const choose = useCallback((index: number) => {
    setCurrent(index);
  }, []);
  return (
    <div className="flex items-start gap-6 pl-2">
      <nav
        aria-label="Quick scroll"
        className="hidden w-4 flex-none flex-col justify-between gap-2 self-stretch overflow-clip pt-1.5 pb-3 md:flex"
      >
        {entries.map((entry, index) => (
          <Tick key={entry.key} current={index === current} index={index} onSelect={select} />
        ))}
      </nav>
      <ol aria-label="Steps" className="flex min-w-0 flex-1 flex-col gap-1">
        {entries.map((entry, index) => (
          <Row
            key={entry.key}
            entry={entry}
            index={index}
            current={index === current}
            last={index === entries.length - 1}
            onSelect={choose}
          />
        ))}
      </ol>
    </div>
  );
};

export const TraceError = ({
  trialNumber,
  onRetry,
}: {
  trialNumber: number;
  onRetry: () => void;
}) => (
  <div className="flex flex-col items-center gap-3 py-8 text-center">
    <WarningCircleIcon aria-hidden className="size-6" />
    <div className="flex flex-col gap-2 text-sm">
      <p className="font-medium">Trace didn&apos;t load</p>
      <p className="text-muted-foreground">
        The trace for trial {trialNumber} is saved but couldn&apos;t be shown.
      </p>
    </div>
    <Button variant="secondary" size="sm" onClick={onRetry}>
      <ArrowClockwiseIcon aria-hidden />
      Try again
    </Button>
  </div>
);
