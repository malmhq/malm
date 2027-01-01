import { Button } from '@malmhq/design-system';
import type { ReactNode } from 'react';
import { useCallback, useState } from 'react';

import type { Text } from '#/features/trial-trace/trace-text';
import { Message, TextBlock, Toggle } from '#/features/trial-trace/trace-text';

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
  /** The tool input, unless the title already says it all; shown with the response. */
  input?: Text;
  /** The full tool output; shown only for the open step, which is also highlighted. */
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

const ToolContent = ({
  entry: { input, response, summary },
  open,
  onToggle,
}: {
  entry: Entry;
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

const RowContent = ({
  entry,
  open,
  linked,
  onToggle,
  time,
}: {
  entry: Entry;
  open: boolean;
  linked: boolean;
  onToggle: () => void;
  time: ReactNode;
}) => (
  <div
    className={`flex min-w-0 flex-1 flex-col items-start ${open && entry.isCall === true ? 'gap-2' : 'gap-1'}`}
  >
    <div className="flex w-full items-center justify-between gap-3">
      <p className="min-w-0 flex-1 text-sm font-medium wrap-anywhere wrap-anywhere">
        {entry.title}
      </p>
      <span className="flex md:hidden">{time}</span>
    </div>
    {entry.body === undefined ? null : <Message text={entry.body} startsOpen={linked} />}
    <ToolContent entry={entry} open={open} onToggle={onToggle} />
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
  open,
  linked,
  last,
  onToggle,
}: {
  ref: typeof showRow | undefined;
  entry: Entry;
  index: number;
  current: boolean;
  open: boolean;
  /** The page was opened on this row. */
  linked: boolean;
  last: boolean;
  onToggle: (index: number) => void;
}) => {
  const toggle = useCallback(() => {
    onToggle(index);
  }, [index, onToggle]);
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
      <RowContent entry={entry} open={open} linked={linked} onToggle={toggle} time={time} />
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
  return { current, setCurrent, linked: new Set(linked) };
};

/** The current rows are open until the reader closes them. */
const useOpenRows = ({ current, setCurrent, linked }: ReturnType<typeof useCurrentRows>) => {
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
  const choose = useCallback(
    (index: number) => {
      setCurrent(new Set([index]));
      setClosed(new Set());
    },
    [setCurrent],
  );
  const toggle = useCallback(
    (index: number) => {
      if (current.has(index) && !closed.has(index)) {
        setClosed(new Set([...closed, index]));
      } else {
        choose(index);
      }
    },
    [choose, closed, current],
  );
  return { current, closed, linked, choose, toggle };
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
  const { current, closed, linked, choose, toggle } = useOpenRows(
    useCurrentRows(entries, selectedStep, selectedKey),
  );
  const select = useCallback(
    (index: number) => {
      choose(index);
      document.querySelector(`#step-${String(index)}`)?.scrollIntoView({ block: 'start' });
    },
    [choose],
  );
  const [scrollTo] = linked;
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
            open={current.has(index) && !closed.has(index)}
            linked={linked.has(index)}
            last={index === entries.length - 1}
            onToggle={toggle}
          />
        ))}
      </ol>
    </div>
  );
};
