import { Button } from '@malmhq/design-system';
import { CornersInIcon, CornersOutIcon, XIcon } from '@phosphor-icons/react';
import { useCallback, useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';

import { ExecutionStatus } from '#/components/executions/execution-status';
import type { ExecutionListItem } from '#/components/executions/execution-status';
import { FilledSelect } from '#/components/ui/filled-select';
import { ScenarioCanvas } from '#/features/evaluation-detail/canvas/scenario-canvas';
import type { Scenario } from '#/features/evaluation-detail/evaluation-data';
import type { ScenarioStatuses } from '#/features/evaluation-detail/scenario-statuses';

const ScenarioSelect = ({
  scenarios,
  value,
  onChange,
  className,
}: {
  scenarios: Scenario[];
  value: string;
  onChange: (id: string) => void;
  className: string;
}) => {
  const options = useMemo(() => scenarios.map(({ id }) => ({ value: id, label: id })), [scenarios]);
  return (
    <FilledSelect
      ariaLabel="Scenario"
      className={className}
      onValueChange={onChange}
      options={options}
      value={value}
    />
  );
};

const ScenarioRow = ({
  id,
  selected,
  status,
  onSelect,
}: {
  id: string;
  selected: boolean;
  status: Pick<ExecutionListItem, 'status' | 'verdict'> | undefined;
  onSelect: (id: string) => void;
}) => {
  const select = useCallback(() => {
    onSelect(id);
  }, [id, onSelect]);
  return (
    // eslint-disable-next-line eslint-js/no-restricted-syntax -- design system 0.4.0 has no list row button; remove with 0.5.0.
    <button
      aria-current={selected}
      className={`flex w-full items-center gap-2 rounded-md p-2 text-left text-sm leading-5 ${selected ? 'bg-muted-subtle font-medium' : ''}`}
      onClick={select}
      type="button"
    >
      {status === undefined ? null : <ExecutionStatus {...status} />}
      <span className="truncate">{id}</span>
    </button>
  );
};

interface FullscreenProps {
  scenarios: Scenario[];
  selected: Scenario;
  onSelect: (id: string) => void;
  onClose: () => void;
}

const FullscreenHeader = ({
  scenarios,
  selectedId,
  onSelect,
  onClose,
}: {
  scenarios: Scenario[];
  selectedId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}) => (
  <div className="flex items-center gap-2 px-4 py-2">
    <Button
      autoFocus
      aria-label="Close fullscreen"
      onClick={onClose}
      size="icon-sm"
      variant="ghost"
    >
      <XIcon />
    </Button>
    <ScenarioSelect
      className="flex-1"
      onChange={onSelect}
      scenarios={scenarios}
      value={selectedId}
    />
  </div>
);

const ScenarioFullscreen = ({ scenarios, selected, onSelect, onClose }: FullscreenProps) => {
  const closeOnEscape = useCallback(
    (event: KeyboardEvent<HTMLDialogElement>) => {
      if (event.key === 'Escape') {
        onClose();
      }
    },
    [onClose],
  );
  return (
    // Escape bubbles up from the focused controls inside this modal.
    // eslint-disable-next-line eslint-js/no-restricted-syntax -- design system 0.4.0 has no fullscreen dialog; remove with 0.5.0.
    <dialog
      aria-label="Scenario canvas"
      aria-modal="true"
      className="fixed inset-0 z-40 m-0 flex h-auto max-h-none w-auto max-w-none flex-col bg-background p-0 text-foreground"
      onKeyDown={closeOnEscape}
      open
    >
      <FullscreenHeader
        onClose={onClose}
        onSelect={onSelect}
        scenarios={scenarios}
        selectedId={selected.id}
      />
      <ScenarioCanvas
        className="w-full flex-1 rounded-none"
        controls={
          <Button aria-label="Exit fullscreen" onClick={onClose} size="icon-sm" variant="ghost">
            <CornersInIcon />
          </Button>
        }
        controlsClassName="bottom-6 left-4"
        key={selected.id}
        scenario={selected}
      />
    </dialog>
  );
};

const useFlag = () => {
  const [on, setOn] = useState(false);
  const turnOn = useCallback(() => {
    setOn(true);
  }, []);
  const turnOff = useCallback(() => {
    setOn(false);
  }, []);
  return [on, turnOn, turnOff] as const;
};

const FullscreenButton = ({ onClick }: { onClick: () => void }) => (
  <Button aria-label="Fullscreen" onClick={onClick} size="icon-sm" variant="ghost">
    <CornersOutIcon />
  </Button>
);

const ScenarioList = ({
  scenarios,
  selectedId,
  statuses,
  onSelect,
}: {
  scenarios: Scenario[];
  selectedId: string;
  statuses: ScenarioStatuses;
  onSelect: (id: string) => void;
}) => (
  <nav aria-label="Scenarios" className="hidden w-60 shrink-0 flex-col gap-1 md:flex">
    {scenarios.map((scenario) => (
      <ScenarioRow
        id={scenario.id}
        key={scenario.id}
        onSelect={onSelect}
        selected={scenario.id === selectedId}
        status={statuses.get(scenario.id)}
      />
    ))}
  </nav>
);

export const ScenariosTab = ({
  scenarios,
  statuses,
}: {
  scenarios: Scenario[];
  statuses: ScenarioStatuses;
}) => {
  const [selectedId, setSelectedId] = useState(scenarios[0]?.id ?? '');
  const [fullscreen, openFullscreen, closeFullscreen] = useFlag();
  const selected = scenarios.find((scenario) => scenario.id === selectedId) ?? scenarios[0];
  if (selected === undefined) {
    return <p className="text-sm text-muted-foreground">This evaluation has no scenarios.</p>;
  }
  return (
    <div className="flex flex-col gap-6 md:flex-row">
      <ScenarioSelect
        className="w-full md:hidden"
        onChange={setSelectedId}
        scenarios={scenarios}
        value={selected.id}
      />
      <ScenarioList
        onSelect={setSelectedId}
        scenarios={scenarios}
        selectedId={selected.id}
        statuses={statuses}
      />
      <ScenarioCanvas
        className="h-118 md:h-156 md:flex-1"
        controls={<FullscreenButton onClick={openFullscreen} />}
        controlsClassName="bottom-3 left-3 md:bottom-4 md:left-4"
        key={selected.id}
        scenario={selected}
      />
      {fullscreen ? (
        <ScenarioFullscreen
          onClose={closeFullscreen}
          onSelect={setSelectedId}
          scenarios={scenarios}
          selected={selected}
        />
      ) : null}
    </div>
  );
};
