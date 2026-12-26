import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@malmhq/design-system';
import { ClockIcon } from '@phosphor-icons/react';
import { Link } from '@tanstack/react-router';

import { AgentIcons } from '#/components/agent-icons';
import type { ExecutionListItem } from '#/components/executions/execution-status';
import { StatusChip } from '#/components/executions/execution-status';
import { formatDate, formatDuration } from '#/lib/format';

type Item = ExecutionListItem;

const executionParams = (execution: string) => ({ execution });

const agentKinds = (item: Item) => item.agents.map((agent) => agent.harness);
const result = (item: Item, suffix = '') => {
  if (item.status === 'queued') {
    return 'Queued';
  }
  if (item.trials_passed === null) {
    return `${item.trials_done}/${item.trials_total} trials`;
  }
  return `${item.trials_passed}/${item.trials_total}${suffix}`;
};

// Figma leaves the duration of queued and running rows empty.
const durationOf = ({ status, p50_duration_ms: p50 }: Item) =>
  status === 'queued' || status === 'running' || p50 === null || p50 === undefined
    ? null
    : formatDuration(p50);

const nameOf = (item: Item) =>
  `${item.evaluation_name}${item.product_version === null ? '' : ` ${item.product_version}`}`;

const DurationChip = ({ time }: { time: string }) => (
  <TooltipProvider>
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs font-medium">
          <ClockIcon aria-hidden className="size-3.5" />
          {time}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={0} showArrow={false}>
        p50 time per scenario
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
);

/** Desktop row (Figma: 64px, cells 40, flex, 96, 104, 132, 168 wide), once the list is 768px wide. */
export const DesktopRow = ({ item }: { item: Item }) => {
  const time = durationOf(item);
  return (
    <Link
      to="/executions/$execution"
      params={executionParams(item.id)}
      className="hidden h-16 items-center rounded-md px-2 text-sm hover:bg-muted-subtle focus-visible:bg-muted-subtle @3xl:flex"
    >
      <span className="w-10 px-2">
        <StatusChip kind={item.mark} />
      </span>
      <span className="min-w-0 flex-1 truncate p-2">{nameOf(item)}</span>
      <span className="w-24 p-2">{result(item)}</span>
      <span className="w-26 px-2">
        <AgentIcons kinds={agentKinds(item)} />
      </span>
      <span className="w-33 pl-2">{time === null ? null : <DurationChip time={time} />}</span>
      <span className="w-42 p-2">{formatDate(item.created_at)}</span>
    </Link>
  );
};

/** Narrow row: status chip, bold name and a wrapping meta line. */
export const MobileRow = ({ item }: { item: Item }) => {
  const time = durationOf(item);
  return (
    <Link
      to="/executions/$execution"
      params={executionParams(item.id)}
      className="flex items-center gap-3 rounded-md px-2 py-3 @3xl:hidden"
    >
      <StatusChip kind={item.mark} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="min-w-0 truncate text-sm font-medium">{nameOf(item)}</div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{result(item, ' passed')}</span>
          <AgentIcons kinds={agentKinds(item)} />
          {time === null ? null : (
            <span className="text-foreground">
              <DurationChip time={time} />
            </span>
          )}
          <span>{formatDate(item.created_at)}</span>
        </div>
      </div>
    </Link>
  );
};
