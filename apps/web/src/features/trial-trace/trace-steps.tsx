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
      // The renderer takes its colour from around it.
      <div className="w-full text-muted-foreground">
        <MarkdownRenderer size="sm">{text.value}</MarkdownRenderer>
      </div>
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
  /** The trace step this row shows or, for a failed check, is linked to. */
  stepId?: number | undefined;
  isCall?: boolean;
  /** A failed check, marked red in the quick scroll. */
  failed?: boolean;
  time: string | undefined;
  icon: ReactNode;
  title: ReactNode;
  summary?: string;
  body?: Text;
  /** The full tool output; shown, with the row highlighted, only for the current step. */
  response?: Text;
}

const tickColor = (current: boolean, failed: boolean) => {
  if (current) {
    return 'bg-foreground';
  }
  return failed ? 'bg-status-failure' : 'bg-muted-foreground/30';
};

const Tick = ({
  current,
  failed,
  index,
  onSelect,
}: {
  current: boolean;
  failed: boolean;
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
      <span className={`size-full rounded-xs ${tickColor(current, failed)}`} />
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

// Stable, so React calls it once, when the row the page opens on appears.
const showRow = (row: HTMLLIElement | null) => {
  row?.scrollIntoView({ block: 'start' });
};

const Row = ({
  ref,
  entry,
  index,
  current,
  last,
  onSelect,
}: {
  ref: typeof showRow | undefined;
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
      ref={ref}
      id={`step-${String(index)}`}
      aria-current={current}
      className={`flex scroll-mt-24 items-start gap-3 rounded-lg py-3 pr-3 pl-2 ${current ? 'bg-muted/50' : ''}`}
    >
      <div className="hidden h-5 items-center md:flex">
        {entry.time === undefined ? (
          // Keeps the rail in line with the timed rows.
          <span className="invisible font-mono text-xs">00:00:00</span>
        ) : (
          time
        )}
      </div>
      <div className="flex w-4 flex-none flex-col items-center gap-1 self-stretch pt-0.5 text-muted-foreground">
        {entry.icon}
        {last ? null : <div className="w-px flex-1 bg-muted-foreground/30" />}
      </div>
      <RowContent entry={entry} open={open} onSelect={select} time={time} />
    </li>
  );
};

/** The rows of the linked step: its calls, or its message when it made none. */
const rowsOf = (entries: Entry[], stepId: number | undefined) => {
  const own = [...entries.entries()].filter(
    ([, entry]) => entry.stepId === stepId && entry.failed !== true,
  );
  const calls = own.filter(([, entry]) => entry.isCall === true);
  return (calls.length === 0 ? own : calls).map(([index]) => index);
};

/** The current rows: the linked row or step, else the last step with a response, as in the design. */
const useCurrentRows = (
  entries: Entry[],
  selectedStep: number | undefined,
  selectedKey: string | undefined,
) => {
  const keyed = entries.findIndex((entry) => entry.key === selectedKey);
  const stepRows = selectedStep === undefined ? [] : rowsOf(entries, selectedStep);
  const linked = keyed === -1 ? stepRows : [keyed];
  const [current, setCurrent] = useState<ReadonlySet<number>>(
    () =>
      new Set(
        linked.length > 0
          ? linked
          : [
              Math.max(
                0,
                entries.findLastIndex((entry) => entry.response !== undefined),
              ),
            ],
      ),
  );
  return { current, setCurrent, scrollTo: linked[0] };
};

const QuickScroll = ({
  entries,
  current,
  onSelect,
}: {
  entries: Entry[];
  current: ReadonlySet<number>;
  onSelect: (index: number) => void;
}) => (
  <nav
    aria-label="Quick scroll"
    className="hidden w-4 flex-none flex-col justify-between gap-2 self-stretch overflow-clip pt-1.5 pb-3 md:flex"
  >
    {entries.map((entry, index) => (
      <Tick
        key={entry.key}
        current={current.has(index)}
        failed={entry.failed === true}
        index={index}
        onSelect={onSelect}
      />
    ))}
  </nav>
);

export const Steps = ({
  entries,
  selectedStep,
  selectedKey,
}: {
  entries: Entry[];
  selectedStep?: number | undefined;
  selectedKey?: string | undefined;
}) => {
  const { current, setCurrent, scrollTo } = useCurrentRows(entries, selectedStep, selectedKey);
  const select = useCallback(
    (index: number) => {
      setCurrent(new Set([index]));
      document.querySelector(`#step-${String(index)}`)?.scrollIntoView({ block: 'start' });
    },
    [setCurrent],
  );
  const choose = useCallback(
    (index: number) => {
      setCurrent(new Set([index]));
    },
    [setCurrent],
  );
  return (
    <div className="flex items-start gap-6 pl-2">
      <QuickScroll entries={entries} current={current} onSelect={select} />
      <ol aria-label="Steps" className="flex min-w-0 flex-1 flex-col gap-1">
        {entries.map((entry, index) => (
          <Row
            key={entry.key}
            ref={index === scrollTo ? showRow : undefined}
            entry={entry}
            index={index}
            current={current.has(index)}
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
