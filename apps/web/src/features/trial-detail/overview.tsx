import { Button, CodeBlock } from '@malmhq/design-system';
import {
  BracketsCurlyIcon,
  CheckIcon,
  FileTextIcon,
  GavelIcon,
  SparkleIcon,
  TreeStructureIcon,
  WarningCircleIcon,
  XIcon,
} from '@phosphor-icons/react';
import { Link } from '@tanstack/react-router';
import { useMemo } from 'react';

import { countKinds, pendingKind, StatusChip } from '#/components/executions/execution-status';
import type { Cells, Check, ResultTrial } from '#/features/trial-detail/trial-data';
import { cellOf, verdictOrder } from '#/features/trial-detail/trial-data';

const Line = ({
  icon,
  muted = false,
  children,
}: {
  icon: React.ReactNode;
  muted?: boolean;
  children: React.ReactNode;
}) => (
  <p className={`flex items-start gap-2 text-sm ${muted ? 'text-muted-foreground' : ''}`}>
    <span className="flex h-5 shrink-0 items-center [&>svg]:size-3.5">{icon}</span>
    <span className="min-w-0 flex-1">{children}</span>
  </p>
);

/** The mark beside the trial's title: a review still to come, else its cell's status. */
export const titleKind = (trial: ResultTrial, cells: Cells) => {
  if (trial.grade_status === 'pending') {
    return pendingKind(trial.judging?.status);
  }
  const cell = cellOf(trial, cells);
  return cell ? countKinds[cell.status] : 'unavailable';
};

/** What a not-yet-passed check says: its text, then the reviewer's or the grader's explanation. */
const pendingText = (trial: ResultTrial) =>
  pendingKind(trial.judging?.status) === 'running' ? 'Independent review running' : 'Review queued';

const CheckMark = ({ check, trial }: { check: Check; trial: ResultTrial }) => (
  <StatusChip
    kind={check.verdict === 'pending' ? pendingKind(trial.judging?.status) : check.verdict}
  />
);

const explanationOf = ({ explanation, kind, verdict }: Check, trial: ResultTrial) => {
  if (explanation !== null && explanation !== '') {
    return explanation;
  }
  return verdict === 'pending' && kind === 'expectation' ? pendingText(trial) : null;
};

type Details = NonNullable<Check['details']>;

const assertionMarks = {
  passed: <CheckIcon aria-hidden className="text-status-success-icon" />,
  failed: <XIcon aria-hidden className="text-status-failure" />,
  ungradable: <WarningCircleIcon aria-hidden className="text-muted-foreground" />,
};

/** What a failed requirement was graded on. All of it is untrusted evidence, shown as text. */
const Graded = ({ command, evidence, assertions, repetitions }: Details) => (
  <>
    {command === undefined ? null : (
      <p className="flex flex-wrap items-center gap-x-2">
        <span className="flex min-w-0 items-start gap-2">
          <span className="flex h-5 shrink-0 items-center">
            <TreeStructureIcon aria-hidden className="size-4" />
          </span>
          <span className="min-w-0 font-mono text-sm wrap-anywhere">{command}</span>
        </span>
        {repetitions === undefined || repetitions.length === 0 ? null : (
          <span className="text-xs text-muted-foreground">
            {repetitions.length === 1 ? 'trial' : 'trials'} {repetitions.join(', ')}
          </span>
        )}
      </p>
    )}
    {evidence === undefined ? null : (
      <>
        <CodeBlock
          code={evidence.text}
          language="text"
          className="w-full [&_pre]:wrap-anywhere [&_pre]:whitespace-pre-wrap"
        />
        {evidence.truncated ? <p className="text-xs text-muted-foreground">Truncated</p> : null}
      </>
    )}
    {assertions.map(({ description, verdict }) => (
      <p key={description} className="flex items-start gap-2 font-mono text-sm">
        <span className="flex h-5 shrink-0 items-center [&>svg]:size-4">
          {assertionMarks[verdict]}
        </span>
        <span className="sr-only">{verdict}:</span>
        <span className="min-w-0 flex-1 wrap-anywhere">{description}</span>
      </p>
    ))}
  </>
);

/** The graded details of a failed requirement, if the run recorded any to show. */
const gradedOf = ({ kind, verdict, details }: Check) =>
  kind === 'requirement' &&
  verdict === 'failed' &&
  details !== undefined &&
  (details.command !== undefined || details.evidence !== undefined || details.assertions.length > 0)
    ? details
    : undefined;

/** The trace row to open: a certain step, else a failed expectation's own row. */
type TraceTarget = { step: number } | { check: string };

const TraceLink = ({
  executionId,
  trialId,
  target,
  compact = false,
}: {
  executionId: string;
  trialId: string;
  target: TraceTarget;
  compact?: boolean;
}) => {
  const params = useMemo(
    () => ({ execution: executionId, trial: trialId }),
    [executionId, trialId],
  );
  return (
    <Button asChild variant="ghost" size={compact ? 'icon-sm' : 'sm'}>
      <Link
        aria-label="View in trace"
        to="/executions/$execution/trials/$trial/trace"
        params={params}
        search={target}
        resetScroll={false}
      >
        <TreeStructureIcon aria-hidden />
        {compact ? null : 'View in trace'}
      </Link>
    </Button>
  );
};

/** Icon only on mobile, with its words on desktop. */
const ViewInTrace = (props: { executionId: string; trialId: string; target: TraceTarget }) => (
  <span className="ml-auto">
    <span className="md:hidden">
      <TraceLink {...props} compact />
    </span>
    <span className="max-md:hidden">
      <TraceLink {...props} />
    </span>
  </span>
);

const traceTarget = ({ id, kind, verdict, details }: Check): TraceTarget | undefined => {
  if (verdict !== 'failed') {
    return undefined;
  }
  if (details?.trace_step_id !== undefined) {
    return { step: details.trace_step_id };
  }
  return kind === 'expectation' ? { check: id } : undefined;
};

/** The lines under a check's head. A passed check has none. */
const CheckBody = ({ check, trial }: { check: Check; trial: ResultTrial }) => {
  const { kind, verdict, description } = check;
  const explanation = explanationOf(check, trial);
  const explanationIcon =
    verdict === 'ungradable' && kind === 'requirement' ? <WarningCircleIcon /> : <GavelIcon />;
  const graded = gradedOf(check);
  if (
    verdict === 'passed' ||
    (graded === undefined && description === null && explanation === null)
  ) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2 md:pl-8.5">
      {graded === undefined ? null : <Graded {...graded} />}
      {description === null || (kind === 'requirement' && verdict !== 'ungradable') ? null : (
        <Line icon={<FileTextIcon />}>{description}</Line>
      )}
      {explanation === null || graded !== undefined ? null : (
        <Line icon={explanationIcon} muted>
          {explanation}
        </Line>
      )}
    </div>
  );
};

const CheckRow = ({
  executionId,
  check,
  trial,
}: {
  executionId: string;
  check: Check;
  trial: ResultTrial;
}) => {
  const { kind } = check;
  const target = traceTarget(check);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <CheckMark check={check} trial={trial} />
        <span className="min-w-0 text-sm font-medium wrap-anywhere">{check.id}</span>
        <span className="flex items-center gap-1 rounded-md bg-muted py-0.5 pr-2 pl-1.5 text-xs font-medium">
          {kind === 'requirement' ? (
            <BracketsCurlyIcon className="size-3.5" />
          ) : (
            <SparkleIcon className="size-3.5" />
          )}
          <span className="capitalize">{kind}</span>
        </span>
        {target === undefined ? null : (
          <ViewInTrace executionId={executionId} trialId={trial.trial_id} target={target} />
        )}
      </div>
      <CheckBody check={check} trial={trial} />
    </div>
  );
};

export const Overview = ({
  executionId,
  trial,
  checks,
}: {
  executionId: string;
  trial: ResultTrial;
  checks: Check[];
}) => (
  <div className="flex flex-col gap-8 pl-2">
    {verdictOrder.map((verdict) => {
      const group = checks.filter((check) => check.verdict === verdict);
      return group.length === 0 ? null : (
        <section
          key={verdict}
          aria-label={verdict}
          className={`flex flex-col ${verdict === 'passed' ? 'gap-2' : 'gap-4'}`}
        >
          <h2 className="sr-only capitalize">
            {verdict} ({group.length})
          </h2>
          {group.map((check) => (
            <CheckRow
              key={`${check.kind}-${check.id}`}
              executionId={executionId}
              check={check}
              trial={trial}
            />
          ))}
        </section>
      );
    })}
  </div>
);
