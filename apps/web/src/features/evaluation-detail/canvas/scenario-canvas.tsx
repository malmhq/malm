import '@xyflow/react/dist/base.css';
import { Button } from '@malmhq/design-system';
import { MinusIcon, PlusIcon } from '@phosphor-icons/react';
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  useNodes,
  useReactFlow,
  useViewport,
} from '@xyflow/react';
import { useCallback, useMemo, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import type { ReactNode } from 'react';

import { CanvasMinimap } from '#/features/evaluation-detail/canvas/canvas-minimap';
import {
  ExpectationsNode,
  PromptNode,
  RequirementCard,
} from '#/features/evaluation-detail/canvas/canvas-nodes';
import { applyChanges, buildGraph } from '#/features/evaluation-detail/canvas/canvas-layout';
import type { CanvasNode } from '#/features/evaluation-detail/canvas/canvas-layout';
import type { Scenario } from '#/features/evaluation-detail/evaluation-data';

/** Edges leave a node at the middle of its header row. */
const handleClass = 'top-6.5! size-px! min-h-0! min-w-0! border-0! bg-transparent!';

const Connected = ({ children }: { children: ReactNode }) => (
  <>
    <Handle className={handleClass} position={Position.Left} type="target" />
    {children}
    <Handle className={handleClass} position={Position.Right} type="source" />
  </>
);

const PromptCanvasNode = ({ data }: NodeProps<CanvasNode>) =>
  data.kind === 'prompt' ? (
    <Connected>
      <PromptNode prompt={data.prompt} />
    </Connected>
  ) : null;

const RequirementCanvasNode = ({ data }: NodeProps<CanvasNode>) =>
  data.kind === 'requirement' ? (
    <Connected>
      <RequirementCard node={data.requirement} />
    </Connected>
  ) : null;

const ExpectationsCanvasNode = ({ data }: NodeProps<CanvasNode>) =>
  data.kind === 'expectations' ? (
    <Connected>
      <ExpectationsNode scenario={data.scenario} />
    </Connected>
  ) : null;

const RegionNode = () => (
  <span className="absolute top-3 left-4 text-xs leading-4 font-medium text-muted-foreground">
    Every trial
  </span>
);

/** Figma draws the dot grid over the "Every trial" box, so the box's fill is outside the nodes, under the grid. */
const RegionFill = () => {
  const { x, y, zoom } = useViewport();
  const region = useNodes<CanvasNode>().find((node) => node.id === 'region');
  return (
    <svg aria-hidden="true" className="absolute inset-0 -z-10 size-full">
      <rect
        className="fill-muted/50 dark:fill-muted"
        height={(region?.height ?? 0) * zoom}
        rx={6 * zoom}
        width={(region?.width ?? 0) * zoom}
        x={x + (region?.position.x ?? 0) * zoom}
        y={y + (region?.position.y ?? 0) * zoom}
      />
    </svg>
  );
};

const nodeTypes = {
  prompt: PromptCanvasNode,
  requirement: RequirementCanvasNode,
  expectations: ExpectationsCanvasNode,
  region: RegionNode,
};

const ZoomControls = ({ extra, className }: { extra?: ReactNode; className: string }) => {
  const { zoomIn, zoomOut } = useReactFlow();
  const { zoom } = useViewport();
  const out = useCallback(() => {
    void zoomOut({ duration: 0 });
  }, [zoomOut]);
  const into = useCallback(() => {
    void zoomIn({ duration: 0 });
  }, [zoomIn]);
  return (
    <div
      className={`absolute z-10 flex items-center gap-1 rounded-md bg-background p-1 ${className}`}
    >
      <Button aria-label="Zoom out" onClick={out} size="icon-sm" variant="ghost">
        <MinusIcon />
      </Button>
      <span className="text-xs leading-4 font-medium">{Math.round(zoom * 100)}%</span>
      <Button aria-label="Zoom in" onClick={into} size="icon-sm" variant="ghost">
        <PlusIcon />
      </Button>
      {extra}
    </div>
  );
};

const CanvasBackground = () => (
  <Background
    className="opacity-35"
    color="var(--muted-foreground)"
    gap={16}
    size={1.5}
    variant={BackgroundVariant.Dots}
  />
);

const proOptions = { hideAttribution: true };
const defaultViewport = { x: 0, y: 0, zoom: 1 };

/** The scenario as left to right nodes: its prompt, what must happen, what a reviewer checks. Pan, zoom, minimap. */
export const ScenarioCanvas = ({
  scenario,
  controls,
  controlsClassName,
  className,
}: {
  scenario: Scenario;
  controls?: ReactNode;
  /** Where the zoom controls sit: Figma's offset differs between the page and fullscreen. */
  controlsClassName: string;
  className: string;
}) => {
  const graph = useMemo(() => buildGraph(scenario), [scenario]);
  const [nodes, setNodes] = useState(graph.nodes);
  const onNodesChange = useCallback((changes: Parameters<typeof applyChanges>[0]) => {
    setNodes((current) => applyChanges(changes, current));
  }, []);
  return (
    <div className={`relative overflow-hidden rounded-md bg-muted-subtle ${className}`}>
      <ReactFlow
        className="bg-transparent"
        defaultViewport={defaultViewport}
        edges={graph.edges}
        maxZoom={1.5}
        minZoom={0.5}
        nodeTypes={nodeTypes}
        nodes={nodes}
        nodesConnectable={false}
        nodesDraggable={false}
        onNodesChange={onNodesChange}
        preventScrolling={false}
        proOptions={proOptions}
        zoomOnScroll={false}
      >
        <RegionFill />
        <CanvasBackground />
        <CanvasMinimap />
        <ZoomControls className={controlsClassName} extra={controls} />
      </ReactFlow>
    </div>
  );
};
