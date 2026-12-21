import { StatusMark } from '@malmhq/design-system';

import { agentName, AgentIcons } from '#/components/agent-icons';

import type { Grid } from '#/features/execution-detail/grid';

export const ExecutionGrid = ({ executionId, grid }: { executionId: string; grid: Grid }) => {
  const { rows } = grid;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 md:overflow-x-auto">
        <div className="text-muted-foreground grid auto-cols-fr grid-flow-col px-2 pb-1 text-xs font-medium max-md:hidden">
          <span>Scenario</span>
          {grid.columns.map((column) => (
            <span className="flex items-center gap-1 pl-2" key={column.key}>
              <AgentIcons decorative kinds={column.kinds} />
              <span className="text-foreground text-sm">{agentName(column.kind)}</span>{' '}
              {column.model}
            </span>
          ))}
        </div>
        {rows.map(({ scenario, cells }) => (
          <div
            className="hover:bg-muted grid auto-cols-fr grid-flow-col items-center rounded-md px-2 max-md:flex max-md:flex-col max-md:items-stretch max-md:gap-2 max-md:py-3"
            key={scenario}
          >
            <span className="h-16 content-center text-sm max-md:h-auto max-md:font-medium">
              {scenario}
            </span>
            {cells.map((cell, index) => {
              const column = grid.columns[index];
              const content = (
                <>
                  <span className="text-sm md:hidden">{agentName(column?.kind ?? '')}</span>
                  <span className="text-muted-foreground text-xs md:hidden">{column?.model}</span>
                  <span className="flex flex-1 items-center gap-2 max-md:justify-end">
                    {cell.status ? <StatusMark status={cell.status} /> : null}
                    <span className="text-sm">{cell.text}</span>
                  </span>
                </>
              );
              return cell.trialId ? (
                <a
                  className="md:hover:bg-muted flex items-center gap-2 rounded-md md:pl-2"
                  href={`/executions/${executionId}/trials/${cell.trialId}`}
                  key={column?.key}
                >
                  {content}
                </a>
              ) : (
                <div className="flex items-center gap-2 md:pl-2" key={column?.key}>
                  {content}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
};
