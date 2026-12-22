import { Button } from '@malmhq/design-system';
import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react';
import { Link, useMatchRoute } from '@tanstack/react-router';
import { useMemo } from 'react';

import { StatusChip } from '#/components/executions/execution-status';
import type { StatusChipKind } from '#/components/executions/execution-status';
import { titleKind } from '#/features/trial-detail/overview';
import { agentKey } from '#/features/execution-detail/grid';
import { cellOf } from '#/features/trial-detail/trial-data';
import type { Cells, ResultTrial } from '#/features/trial-detail/trial-data';

const resultKinds: Record<ResultTrial['result'], StatusChipKind> = {
  passed: 'passed',
  failed: 'failed',
  ungradable: 'ungradable',
  error: 'unavailable',
  not_graded: 'unavailable',
};

const Step = ({
  label,
  icon,
  executionId,
  trial,
}: {
  label: string;
  icon: React.ReactNode;
  executionId: string;
  trial: ResultTrial | undefined;
}) => {
  // The pager stays on the tab it is used from; Overview has none.
  const onTrace =
    useMatchRoute()({ to: '/executions/$execution/trials/$trial/trace', fuzzy: true }) !== false;
  const trialId = trial?.trial_id ?? '';
  const params = useMemo(
    () => ({ execution: executionId, trial: trialId }),
    [executionId, trialId],
  );
  if (trial === undefined) {
    return (
      <Button variant="ghost" size="icon-sm" aria-label={label} disabled>
        {icon}
      </Button>
    );
  }
  return (
    <Button asChild variant="ghost" size="icon-sm">
      <Link
        aria-label={label}
        to={
          onTrace
            ? '/executions/$execution/trials/$trial/trace'
            : '/executions/$execution/trials/$trial/reviews'
        }
        params={params}
      >
        {icon}
      </Link>
    </Button>
  );
};

/** "Trial N of M" over the repetitions of this trial, in repetition order. */
export const TrialPager = ({
  executionId,
  trial,
  trials,
  cells,
}: {
  executionId: string;
  trial: ResultTrial;
  trials: ResultTrial[];
  cells: Cells;
}) => {
  const repetitions = trials
    .filter(
      (other) => other.scenario_id === trial.scenario_id && agentKey(other) === agentKey(trial),
    )
    .toSorted((a, b) => a.repetition - b.repetition);
  const index = repetitions.findIndex(({ trial_id: id }) => id === trial.trial_id);
  return (
    <nav
      aria-label="Trials"
      className="flex w-full items-center justify-between gap-2 md:ml-auto md:w-auto"
    >
      <Step
        label="Previous trial"
        icon={<CaretLeftIcon aria-hidden />}
        executionId={executionId}
        trial={repetitions[index - 1]}
      />
      <span className="flex items-center gap-2 text-sm font-medium">
        <StatusChip
          size={16}
          kind={
            trial.grade_status === 'pending' ? titleKind(trial, cells) : resultKinds[trial.result]
          }
        />
        Trial {trial.repetition} of {cellOf(trial, cells)?.trials_total}
      </span>
      <Step
        label="Next trial"
        icon={<CaretRightIcon aria-hidden />}
        executionId={executionId}
        trial={repetitions[index + 1]}
      />
    </nav>
  );
};
