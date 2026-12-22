import type { AggregateStatus } from '@malmhq/design-system';
import { CircleNotchIcon, ClockIcon, WarningCircleIcon } from '@phosphor-icons/react';

import type { components } from '#/lib/api-schema.gen';

export type ExecutionListItem = components['schemas']['executionList']['items'][number];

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

// Figma's small heavy strokes, drawn on its 22px tile, so no icon library matches them.
const minus = 'M8.083 11H13.916';

const chips = {
  passed: {
    path: 'M7.792 11.292L9.834 13.333L14.209 8.667',
    label: 'Passed',
    tone: 'chip-success',
  },
  failed: {
    path: 'M8.667 8.667L13.333 13.333M13.333 8.667L8.667 13.333',
    label: 'Failed',
    tone: 'chip-failure',
  },
  mixed: { path: minus, label: 'Incomplete', tone: 'chip-warning' },
  queued: { Glyph: ClockIcon, label: 'Queued', tone: 'bg-muted text-muted-foreground' },
  running: { Glyph: CircleNotchIcon, label: 'Running', tone: 'bg-muted text-foreground' },
  ungradable: {
    Glyph: WarningCircleIcon,
    label: 'Ungradable',
    tone: 'bg-muted text-muted-foreground',
  },
  unavailable: { path: minus, label: 'No verdict', tone: 'bg-muted text-muted-foreground' },
};

export type StatusChipKind = keyof typeof chips;

/** All passed, none passed, some of each, or nothing to count. */
export const passedKind = (passed: number, total: number): StatusChipKind => {
  if (total === 0) {
    return 'unavailable';
  }
  if (passed === total) {
    return 'passed';
  }
  return passed === 0 ? 'failed' : 'mixed';
};

/** A grade still to come: running once its review has started, queued before. */
export const pendingKind = (reviewing: string | undefined) =>
  reviewing === 'running' || reviewing === 'capturing' ? 'running' : 'queued';

type Run = Pick<ExecutionListItem, 'status' | 'verdict'> & {
  stage?: ExecutionListItem['stage'] | undefined;
  trials_passed?: number | null;
};

const kindFor = ({ status, stage, verdict, trials_passed: passed }: Run): StatusChipKind => {
  if (verdict === null && status === 'queued') {
    return 'queued';
  }
  // Trials can be over while their grades are still to come.
  if (verdict === null && (status === 'running' || (stage !== undefined && stage !== 'done'))) {
    return 'running';
  }
  // The API says failed when any trial failed; Figma keeps the x for runs where none passed.
  if (verdict === 'incomplete' || (verdict === 'failed' && (passed ?? 0) > 0)) {
    return 'mixed';
  }
  return verdict ?? 'unavailable';
};

/** The tinted status chip (Figma: 22px; 16px for review rows). */
export const StatusChip = ({ kind, size = 22 }: { kind: StatusChipKind; size?: 16 | 22 }) => {
  const chip = chips[kind];
  const { label, tone } = chip;
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-md ${tone} ${size === 22 ? 'size-5.5' : 'size-4'}`}
    >
      {'path' in chip ? (
        <svg aria-label={label} className="size-3.5" role="img" viewBox="4 4 14 14" fill="none">
          <path
            d={chip.path}
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <chip.Glyph aria-label={label} className="size-3.5" />
      )}
    </span>
  );
};

/** The chip of an execution: queued and running show a clock and a ring until there is a verdict. */
export const ExecutionStatus = (props: Run) => <StatusChip kind={kindFor(props)} />;
