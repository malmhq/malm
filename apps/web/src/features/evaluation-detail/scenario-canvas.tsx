import { Button } from '@malmhq/design-system';
import { Minus, Plus } from '@phosphor-icons/react';
import { useCallback, useId, useState } from 'react';
import { Fragment } from 'react';
import type { ReactNode } from 'react';

import type { Scenario } from '#/features/evaluation-detail/evaluation-data';
import {
  ExpectationsNode,
  PromptNode,
  RequirementCard,
} from '#/features/evaluation-detail/canvas-nodes';
import type { RequirementNode } from '#/features/evaluation-detail/scenario-nodes';
import { requirementNodes } from '#/features/evaluation-detail/scenario-nodes';

const zoomSteps = [
  { percent: 50, className: 'scale-50' },
  { percent: 75, className: 'scale-75' },
  { percent: 100, className: 'scale-100' },
  { percent: 125, className: 'scale-125' },
  { percent: 150, className: 'scale-150' },
] as const;

const solid = 'absolute top-6.5 border-t border-foreground/60';
const dashed = 'absolute border-dashed border-muted-foreground/50';

const Line = ({ className }: { className: string }) => (
  <div aria-hidden="true" className={className} />
);

/** Edges leave a node at its header row (26px down) and run 48px, the column gap, to the next one. */
const Cell = ({ row, children }: { row: 1 | 2; children: ReactNode }) => (
  <div className={`relative ${row === 1 ? 'row-start-1' : 'row-start-2'}`}>{children}</div>
);

const Dots = () => {
  const id = useId();
  return (
    <svg aria-hidden="true" className="text-muted-foreground/35 absolute inset-0 size-full">
      <defs>
        <pattern height="16" id={id} patternUnits="userSpaceOnUse" width="16">
          <rect fill="currentColor" height="1.5" width="1.5" />
        </pattern>
      </defs>
      <rect fill={`url(#${id})`} height="100%" width="100%" />
    </svg>
  );
};

const TopCell = ({
  column,
  hasChecks,
  isExpectations,
  hasNode,
  children,
}: {
  column: number;
  hasChecks: boolean;
  isExpectations: boolean;
  hasNode: boolean;
  children: ReactNode;
}) => (
  <Cell row={1}>
    {column === 0 ? null : <Line className={`${solid} -left-12 ${hasNode ? 'w-12' : 'right-0'}`} />}
    {hasChecks && (column === 1 || isExpectations) ? (
      <Line className={`${dashed} top-6.5 -bottom-3 -left-6 border-l`} />
    ) : null}
    {children}
  </Cell>
);

const bottomLine = (column: number, isExpectations: boolean, hasNode: boolean) => {
  if (column === 0) {
    return null;
  }
  if (isExpectations) {
    return `${dashed} -left-12 -top-3 h-9.5 w-6 rounded-br-md border-r border-b`;
  }
  if (column === 1) {
    return `${dashed} -left-6 -top-3 h-9.5 w-6 rounded-bl-md border-b border-l`;
  }
  return `${dashed} top-6.5 -left-12 ${hasNode ? 'w-12' : 'right-0'} border-t`;
};

const BottomCell = ({
  column,
  isExpectations,
  node,
}: {
  column: number;
  isExpectations: boolean;
  node: RequirementNode | undefined;
}) => {
  const line = bottomLine(column, isExpectations, node !== undefined);
  return (
    <Cell row={2}>
      {line === null ? null : <Line className={line} />}
      {node ? <RequirementCard node={node} /> : null}
    </Cell>
  );
};

/** Ordered steps run along the top row, requirements that count at any time along the bottom one. */
const TrialGraph = ({ scenario }: { scenario: Scenario }) => {
  const nodes = requirementNodes(scenario);
  const steps = nodes
    .filter((node) => node.scope === 'step')
    .toSorted((first, second) => (first.step ?? 0) - (second.step ?? 0));
  const checks = nodes.filter((node) => node.scope === 'check');
  const hasExpectations = (scenario.expectations?.length ?? 0) > 0;
  const hasChecks = checks.length > 0;
  const count = 1 + Math.max(steps.length, checks.length) + (hasExpectations ? 1 : 0);
  return (
    <div className="grid auto-cols-max grid-flow-col gap-x-12 gap-y-3">
      {Array.from({ length: count }, (_, column) => {
        const isExpectations = hasExpectations && column === count - 1;
        const step = steps[column - 1];
        const check = isExpectations ? undefined : checks[column - 1];
        let top = step ? <RequirementCard node={step} /> : null;
        if (column === 0) {
          top = <PromptNode prompt={scenario.prompt} />;
        } else if (isExpectations) {
          top = <ExpectationsNode scenario={scenario} />;
        }
        return (
          <Fragment key={`column-${String(column)}`}>
            <TopCell
              column={column}
              hasChecks={hasChecks}
              hasNode={step !== undefined || isExpectations}
              isExpectations={isExpectations}
            >
              {top}
            </TopCell>
            {hasChecks ? (
              <BottomCell column={column} isExpectations={isExpectations} node={check} />
            ) : null}
          </Fragment>
        );
      })}
    </div>
  );
};

/** The scenario as left to right nodes: its prompt, what must happen, what a reviewer checks. */
export const ScenarioCanvas = ({
  scenario,
  controls,
}: {
  scenario: Scenario;
  controls?: ReactNode;
}) => {
  const [zoomIndex, setZoomIndex] = useState(2);
  const zoom = zoomSteps[zoomIndex] ?? zoomSteps[2];
  const zoomOut = useCallback(() => setZoomIndex((index) => index - 1), []);
  const zoomIn = useCallback(() => setZoomIndex((index) => index + 1), []);
  const runLevel = requirementNodes(scenario).filter((node) => node.scope === 'run');
  return (
    <div className="bg-muted-subtle relative min-h-160 flex-1 overflow-hidden rounded-md">
      <Dots />
      <div className="absolute inset-0 overflow-auto p-4">
        <div className={`origin-top-left ${zoom.className} w-max`}>
          <div className="bg-muted/50 flex flex-col gap-3 rounded-md p-4">
            <span className="text-muted-foreground text-xs font-medium">Every trial</span>
            {runLevel.length === 0 ? null : (
              <div className="flex gap-4">
                {runLevel.map((node) => (
                  <RequirementCard key={node.id} node={node} />
                ))}
              </div>
            )}
            <TrialGraph scenario={scenario} />
          </div>
        </div>
      </div>
      <div className="bg-background absolute right-3 bottom-3 flex items-center gap-1 rounded-md p-1">
        <Button
          aria-label="Zoom out"
          disabled={zoomIndex === 0}
          onClick={zoomOut}
          size="icon-sm"
          variant="ghost"
        >
          <Minus />
        </Button>
        <span className="w-12 text-center text-xs font-medium">{zoom.percent}%</span>
        <Button
          aria-label="Zoom in"
          disabled={zoomIndex === zoomSteps.length - 1}
          onClick={zoomIn}
          size="icon-sm"
          variant="ghost"
        >
          <Plus />
        </Button>
        {controls}
      </div>
    </div>
  );
};
