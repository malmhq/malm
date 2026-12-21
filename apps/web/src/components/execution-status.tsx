import type { components } from '#/lib/api-schema.gen';

export type ExecutionListItem = components['schemas']['executionList']['items'][number];

const inProgress = new Set<ExecutionListItem['status']>([
  'queued',
  'preparing',
  'running',
  'finalizing',
  'stopping',
]);

/** The 22px status square: the verdict once there is one, else the run state. */
const statusSquare = (item: ExecutionListItem) => {
  if (item.verdict === 'passed') {
    return { glyph: '✓', className: 'bg-success', label: 'Passed' };
  }
  if (item.verdict === 'failed') {
    return { glyph: '✕', className: 'bg-destructive', label: 'Failed' };
  }
  if (item.verdict === 'incomplete') {
    return { glyph: '!', className: 'bg-warning', label: 'Incomplete' };
  }
  return inProgress.has(item.status) && item.status !== 'queued'
    ? { glyph: '●', className: 'bg-info', label: 'Running' }
    : { glyph: '○', className: 'bg-muted', label: item.status };
};

export const ExecutionStatus = ({ item }: { item: ExecutionListItem }) => {
  const square = statusSquare(item);
  return (
    <span
      role="img"
      aria-label={square.label}
      className={`flex size-5.5 shrink-0 items-center justify-center rounded-md text-xs ${square.className}`}
    >
      {square.glyph}
    </span>
  );
};
