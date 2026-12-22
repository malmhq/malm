import {
  BracketsCurlyIcon,
  FileTextIcon,
  GavelIcon,
  SparkleIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react';

import { passedKind, pendingKind, StatusChip } from '#/components/executions/execution-status';
import type { Check, ResultTrial } from '#/features/trial-detail/trial-data';
import { repetitionsOf, verdictOrder } from '#/features/trial-detail/trial-data';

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
    <span className="flex h-5 items-center [&>svg]:size-3.5">{icon}</span>
    <span className="min-w-0 flex-1">{children}</span>
  </p>
);

/** The mark beside the trial's title: a review still to come, else how many repetitions passed. */
export const titleKind = (trial: ResultTrial, trials: ResultTrial[]) => {
  if (trial.grade_status === 'pending') {
    return pendingKind(trial.judging?.status);
  }
  const repetitions = repetitionsOf(trial, trials);
  return passedKind(
    repetitions.filter(({ result }) => result === 'passed').length,
    repetitions.length,
  );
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

const CheckRow = ({ check, trial }: { check: Check; trial: ResultTrial }) => {
  const { kind, verdict, description } = check;
  const explanation = explanationOf(check, trial);
  const explanationIcon =
    verdict === 'ungradable' && kind === 'requirement' ? <WarningCircleIcon /> : <GavelIcon />;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <CheckMark check={check} trial={trial} />
        <span className="text-sm font-medium">{check.id}</span>
        <span className="flex items-center gap-1 rounded-md bg-muted py-0.5 pr-2 pl-1.5 text-xs font-medium">
          {kind === 'requirement' ? (
            <BracketsCurlyIcon className="size-3.5" />
          ) : (
            <SparkleIcon className="size-3.5" />
          )}
          <span className="capitalize">{kind}</span>
        </span>
      </div>
      {verdict === 'passed' || (description === null && explanation === null) ? null : (
        <div className="flex flex-col gap-2 md:pl-8.5">
          {description === null || (kind === 'requirement' && verdict !== 'ungradable') ? null : (
            <Line icon={<FileTextIcon />}>{description}</Line>
          )}
          {explanation === null ? null : (
            <Line icon={explanationIcon} muted>
              {explanation}
            </Line>
          )}
        </div>
      )}
    </div>
  );
};

export const Overview = ({ trial, checks }: { trial: ResultTrial; checks: Check[] }) => (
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
            <CheckRow key={`${check.kind}-${check.id}`} check={check} trial={trial} />
          ))}
        </section>
      );
    })}
  </div>
);
