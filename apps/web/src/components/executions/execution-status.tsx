import type { AggregateStatus } from '@malmhq/design-system';
import { CheckIcon, CircleNotchIcon, ClockIcon, MinusIcon, XIcon } from '@phosphor-icons/react';

import type { components } from '#/lib/api-schema.gen';

export type ExecutionListItem = components['schemas']['executionList']['items'][number];

/** The mark of one trial result. */
export const resultMarks: Record<
  components['schemas']['executionResultsResponse']['execution']['trials'][number]['result'],
  AggregateStatus
> = {
  passed: 'passed',
  failed: 'failed',
  ungradable: 'unassessable',
  error: 'unavailable',
  not_graded: 'unavailable',
};

/** The mark of one review grade. */
export const gradeMarks: Record<
  components['schemas']['executionResultsResponse']['execution']['trials'][number]['reviews'][number]['grade'],
  AggregateStatus
> = {
  passed: 'passed',
  failed: 'failed',
  ungradable: 'unassessable',
  pending: 'unassessable',
  error: 'unavailable',
};

const chips = {
  passed: {
    Glyph: CheckIcon,
    label: 'Passed',
    tone: 'bg-status-success-tint text-status-success',
  },
  failed: {
    Glyph: XIcon,
    label: 'Failed',
    tone: 'bg-status-failure-tint text-status-failure',
  },
  mixed: {
    Glyph: MinusIcon,
    label: 'Incomplete',
    tone: 'bg-status-warning-tint text-status-warning',
  },
  queued: { Glyph: ClockIcon, label: 'Queued', tone: 'bg-muted text-muted-foreground' },
  running: { Glyph: CircleNotchIcon, label: 'Running', tone: 'bg-muted text-muted-foreground' },
  unavailable: { Glyph: MinusIcon, label: 'No verdict', tone: 'bg-muted text-muted-foreground' },
};

export type StatusChipKind = keyof typeof chips;

const kindFor = ({
  status,
  verdict,
}: Pick<ExecutionListItem, 'status' | 'verdict'>): StatusChipKind => {
  if (verdict === null && (status === 'queued' || status === 'running')) {
    return status;
  }
  if (verdict === 'incomplete') {
    return 'mixed';
  }
  return verdict ?? 'unavailable';
};

/** The tinted status chip (Figma: 22px; 16px for review rows). */
export const StatusChip = ({ kind, size = 22 }: { kind: StatusChipKind; size?: 16 | 22 }) => {
  const { Glyph, label, tone } = chips[kind];
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-md ${tone} ${size === 22 ? 'size-5.5' : 'size-4'}`}
    >
      <Glyph aria-hidden weight="bold" className={size === 22 ? 'size-3.5' : 'size-2.5'} />
      <span className="sr-only">{label}</span>
    </span>
  );
};

/** The chip of an execution: queued and running show a clock and a ring until there is a verdict. */
export const ExecutionStatus = (props: Pick<ExecutionListItem, 'status' | 'verdict'>) => (
  <StatusChip kind={kindFor(props)} />
);
