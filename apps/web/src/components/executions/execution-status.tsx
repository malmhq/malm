import { StatusMark } from '@malmhq/design-system';
import type { AggregateStatus } from '@malmhq/design-system';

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

const chips = {
  passed: { status: 'passed', label: 'Passed' },
  failed: { status: 'failed', label: 'Failed' },
  mixed: { status: 'mixed', label: 'Incomplete' },
  queued: { status: 'queued', label: 'Queued' },
  running: { status: 'running', label: 'Running' },
  ungradable: { status: 'unassessable', label: 'Ungradable' },
  unavailable: { status: 'unavailable', label: 'No verdict' },
} as const;

export type StatusChipKind = keyof typeof chips;

type CellStatus =
  components['schemas']['executionResultsResponse']['execution']['cells'][number]['status'];

/** The mark of a cell or scenario status the server worked out. */
export const countKinds: Record<CellStatus, StatusChipKind> = {
  passed: 'passed',
  partial: 'mixed',
  failed: 'failed',
  pending: 'queued',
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
export const StatusChip = ({ kind, size = 22 }: { kind: StatusChipKind; size?: 16 | 22 }) => (
  <StatusMark size={size} variant="chip" {...chips[kind]} />
);

/** The chip of an execution: queued and running show a clock and a ring until there is a verdict. */
export const ExecutionStatus = (props: Run) => <StatusChip kind={kindFor(props)} />;
