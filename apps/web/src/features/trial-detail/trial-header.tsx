import { Button, StatusMark } from '@malmhq/design-system';
import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react';
import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';

import { resultMarks } from '#/components/executions/execution-status';
import { HeaderChip, PageHeader } from '#/components/page-header';
import type { ResultTrial } from '#/features/trial-detail/trial-data';

const StepButton = ({
  executionId,
  target,
  label,
  children,
}: {
  executionId: string;
  target: ResultTrial | undefined;
  label: string;
  children: React.ReactNode;
}) => {
  const navigate = useNavigate();
  const go = useCallback(() => {
    if (target !== undefined) {
      void navigate({
        to: '/executions/$execution/trials/$trial',
        params: { execution: executionId, trial: target.trial_id },
      });
    }
  }, [navigate, executionId, target]);
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      disabled={target === undefined}
      onClick={go}
    >
      {children}
    </Button>
  );
};

const executionParams = (execution: string) => ({ execution });

export const TrialHeader = ({
  executionId,
  trial,
}: {
  executionId: string;
  trial: ResultTrial;
}) => (
  <PageHeader
    backTo="/executions/$execution"
    backParams={executionParams(executionId)}
    backLabel="Execution"
    status={<StatusMark status={resultMarks[trial.result]} size={20} />}
    title={trial.scenario_id}
  >
    <HeaderChip>{trial.model}</HeaderChip>
    <HeaderChip>{`Repetition ${String(trial.repetition)}`}</HeaderChip>
  </PageHeader>
);

/** Previous and next trial around "Trial N of M" with the open trial's result mark. */
export const TrialSwitcher = ({
  executionId,
  trial,
  trials,
}: {
  executionId: string;
  trial: ResultTrial;
  trials: ResultTrial[];
}) => {
  const index = trials.findIndex((item) => item.trial_id === trial.trial_id);
  return (
    <div className="flex items-center justify-between gap-2">
      <StepButton executionId={executionId} target={trials[index - 1]} label="Previous trial">
        <CaretLeftIcon />
      </StepButton>
      <StatusMark status={resultMarks[trial.result]} size={16}>
        <span className="text-sm font-medium">{`Trial ${String(index + 1)} of ${String(trials.length)}`}</span>
      </StatusMark>
      <StepButton executionId={executionId} target={trials[index + 1]} label="Next trial">
        <CaretRightIcon />
      </StepButton>
    </div>
  );
};
