import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@malmhq/design-system';
import { CornersInIcon, CornersOutIcon, XIcon } from '@phosphor-icons/react';
import { useCallback, useState } from 'react';
import type { KeyboardEvent } from 'react';

import type { Scenario } from '#/features/evaluation-detail/evaluation-data';
import { ScenarioCanvas } from '#/features/evaluation-detail/scenario-canvas';

const ScenarioSelect = ({
  scenarios,
  value,
  onChange,
}: {
  scenarios: Scenario[];
  value: string;
  onChange: (id: string) => void;
}) => {
  const change = useCallback(
    (id: string | null) => {
      onChange(String(id));
    },
    [onChange],
  );
  return (
    <Select onValueChange={change} value={value}>
      <SelectTrigger aria-label="Scenario" className="w-full md:w-auto" size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {scenarios.map((scenario) => (
          <SelectItem key={scenario.id} value={scenario.id}>
            {scenario.id}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const ScenarioButton = ({
  id,
  selected,
  onSelect,
}: {
  id: string;
  selected: boolean;
  onSelect: (id: string) => void;
}) => {
  const select = useCallback(() => {
    onSelect(id);
  }, [id, onSelect]);
  return (
    <Button
      aria-current={selected}
      className="justify-start"
      onClick={select}
      variant={selected ? 'secondary' : 'ghost'}
    >
      <span className="truncate">{id}</span>
    </Button>
  );
};

interface FullscreenProps {
  scenarios: Scenario[];
  selected: Scenario;
  onSelect: (id: string) => void;
  onClose: () => void;
}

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
    <dialog
      aria-label="Scenario canvas"
      aria-modal="true"
      className="bg-background fixed inset-0 z-40 m-0 flex h-auto max-h-none w-auto max-w-none flex-col gap-2 p-2"
      onKeyDown={closeOnEscape}
      open
    >
      <div className="flex items-center gap-2">
        <Button
          autoFocus
          aria-label="Close fullscreen"
          onClick={onClose}
          size="icon-sm"
          variant="ghost"
        >
          <XIcon />
        </Button>
        <ScenarioSelect onChange={onSelect} scenarios={scenarios} value={selected.id} />
      </div>
      <ScenarioCanvas
        controls={
          <Button aria-label="Exit fullscreen" onClick={onClose} size="icon-sm" variant="ghost">
            <CornersInIcon />
          </Button>
        }
        key={selected.id}
        scenario={selected}
      />
    </dialog>
  );
};

export const ScenariosTab = ({ scenarios }: { scenarios: Scenario[] }) => {
  const [selectedId, setSelectedId] = useState(scenarios[0]?.id ?? '');
  const [fullscreen, setFullscreen] = useState(false);
  const openFullscreen = useCallback(() => {
    setFullscreen(true);
  }, []);
  const closeFullscreen = useCallback(() => {
    setFullscreen(false);
  }, []);
  const selected = scenarios.find((scenario) => scenario.id === selectedId) ?? scenarios[0];
  if (selected === undefined) {
    return <p className="text-muted-foreground text-sm">This evaluation has no scenarios.</p>;
  }
  return (
    <div className="flex flex-col gap-3 md:flex-row md:gap-6">
      <div className="md:hidden">
        <ScenarioSelect onChange={setSelectedId} scenarios={scenarios} value={selected.id} />
      </div>
      <nav aria-label="Scenarios" className="hidden w-60 shrink-0 flex-col gap-1 md:flex">
        {scenarios.map((scenario) => (
          <ScenarioButton
            id={scenario.id}
            key={scenario.id}
            onSelect={setSelectedId}
            selected={scenario.id === selected.id}
          />
        ))}
      </nav>
      <ScenarioCanvas
        controls={
          <Button aria-label="Fullscreen" onClick={openFullscreen} size="icon-sm" variant="ghost">
            <CornersOutIcon />
          </Button>
        }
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
