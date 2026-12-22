import { InputGroup, InputGroupAddon, InputGroupInput, StatusMark } from '@malmhq/design-system';
import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { Link } from '@tanstack/react-router';
import type { ChangeEvent } from 'react';
import { useCallback, useState } from 'react';

import { agentName, AgentIcons } from '#/components/agent-icons';

import type { Grid } from '#/features/execution-detail/grid';

const nonWord = /[^a-z0-9]+/u;

const trialParams = (execution: string, trial: string) => ({ execution, trial });

type Column = Grid['columns'][number];
type Cell = Grid['rows'][number]['cells'][number];

const CellContent = ({ cell, column }: { cell: Cell; column: Column | undefined }) => (
  <>
    <span className="flex-1 md:hidden">
      <span className="flex items-center gap-2 pl-2">
        {column === undefined ? null : <AgentIcons decorative kinds={column.kinds} />}
        <span className="text-sm">{agentName(column?.kind ?? '')}</span>
        <span className="text-muted-foreground text-xs">{column?.model}</span>
      </span>
    </span>
    <span className="flex items-center gap-2">
      {cell.status === undefined ? null : <StatusMark status={cell.status} />}
      <span className="text-sm">{cell.text}</span>
    </span>
  </>
);

const GridCell = ({
  cell,
  column,
  executionId,
}: {
  cell: Cell;
  column: Column | undefined;
  executionId: string;
}) =>
  cell.trialId === undefined ? (
    <div className="flex items-center gap-2 md:pl-2">
      <CellContent cell={cell} column={column} />
    </div>
  ) : (
    <Link
      className="md:hover:bg-muted flex items-center gap-2 rounded-md md:pl-2"
      to="/executions/$execution/trials/$trial"
      params={trialParams(executionId, cell.trialId)}
    >
      <CellContent cell={cell} column={column} />
    </Link>
  );

const GridHeader = ({ columns }: { columns: Column[] }) => (
  <div className="max-md:hidden">
    <div className="text-muted-foreground grid auto-cols-fr grid-flow-col px-2 pb-1 text-xs font-medium">
      <span className="pl-2">Scenario</span>
      {columns.map((column) => (
        <span className="flex items-center gap-2 pl-2" key={column.key}>
          <AgentIcons decorative kinds={column.kinds} />
          <span className="text-foreground text-sm">{agentName(column.kind)}</span>
          {column.model}
        </span>
      ))}
    </div>
  </div>
);

export const ExecutionGrid = ({ executionId, grid }: { executionId: string; grid: Grid }) => {
  const [search, setSearch] = useState('');
  const change = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setSearch(event.target.value);
  }, []);
  const query = search.trim().toLowerCase();
  // shortcut: matches the start of the name or of any word in it, not any substring (the no-includes rule).
  const rows = grid.rows.filter(({ scenario }) =>
    [scenario, ...scenario.toLowerCase().split(nonWord)].some((part) =>
      part.toLowerCase().startsWith(query),
    ),
  );
  return (
    <section className="flex flex-col gap-6">
      <InputGroup>
        <InputGroupAddon>
          <MagnifyingGlassIcon />
        </InputGroupAddon>
        <InputGroupInput
          aria-label="Search scenarios"
          onChange={change}
          placeholder="Search scenarios"
          value={search}
        />
      </InputGroup>
      <div className="flex flex-col gap-4 md:gap-1 md:overflow-x-auto">
        <GridHeader columns={grid.columns} />
        {rows.map(({ scenario, cells }) => (
          <div
            className="hover:bg-muted grid gap-2 rounded-md px-2 md:auto-cols-fr md:grid-flow-col md:items-center"
            key={scenario}
          >
            <span className="content-center text-sm max-md:font-medium md:h-16 md:pl-2">
              {scenario}
            </span>
            {cells.map((cell, index) => (
              <GridCell
                cell={cell}
                column={grid.columns[index]}
                executionId={executionId}
                key={grid.columns[index]?.key}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
};
