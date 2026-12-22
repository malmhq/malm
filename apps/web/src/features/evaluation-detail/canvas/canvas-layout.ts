import { applyNodeChanges } from '@xyflow/react';
import type { Edge, Node, NodeChange } from '@xyflow/react';

import type { Scenario } from '#/features/evaluation-detail/evaluation-data';
import type { RequirementNode } from '#/features/evaluation-detail/canvas/scenario-nodes';
import { requirementNodes } from '#/features/evaluation-detail/canvas/scenario-nodes';

/** Figma's canvas, in pixels: the region box, the gaps between nodes and the node widths. */
const regionInset = 16;
const originX = 32;
const labelBottom = 52;
const runGap = 16;
const columnGap = 48;
const rowGap = 12;
const runToGraphGap = 18;
const promptWidth = 272;
const requirementWidth = 288;
const runWidth = 272;
const expectationsWidth = 320;
/** Edges leave a node at the middle of its header row. */
export const handleTop = 26;

export type CanvasNode = Node<
  | { kind: 'prompt'; prompt: string }
  | { kind: 'requirement'; requirement: RequirementNode }
  | { kind: 'expectations'; scenario: Scenario }
  | { kind: 'region' }
  | { kind: 'spacer' },
  string
>;

const solid = {
  stroke: 'var(--foreground)',
  strokeOpacity: 0.6,
  strokeWidth: 1.5,
};
const dashed = {
  stroke: 'var(--muted-foreground)',
  strokeOpacity: 0.5,
  strokeWidth: 1,
  strokeDasharray: '4 4',
};

const makeNode = (
  id: string,
  type: CanvasNode['type'],
  data: CanvasNode['data'],
  width?: number,
): CanvasNode => ({
  id,
  type,
  data,
  position: { x: 0, y: 0 },
  ...(width === undefined ? {} : { width }),
  draggable: false,
  // Selectable only so that the node takes pointer events: its long values open a popover.
  focusable: false,
  connectable: false,
});

const link = (source: string, target: string, style: typeof solid | typeof dashed): Edge => ({
  id: `${source}>${target}`,
  source,
  target,
  style,
  selectable: false,
  focusable: false,
});

const requirementNode = (id: string, requirement: RequirementNode, width: number) =>
  makeNode(id, 'requirement', { kind: 'requirement', requirement }, width);

const spacer = (id: string) => makeNode(id, 'spacer', { kind: 'spacer' }, requirementWidth);

interface Parts {
  steps: RequirementNode[];
  checks: RequirementNode[];
  hasExpectations: boolean;
  count: number;
}

const topNode = (scenario: Scenario, parts: Parts, column: number) => {
  const id = `top:${String(column)}`;
  const step = parts.steps[column - 1];
  if (column === 0) {
    return makeNode(id, 'prompt', { kind: 'prompt', prompt: scenario.prompt }, promptWidth);
  }
  if (parts.hasExpectations && column === parts.count - 1) {
    return makeNode(id, 'expectations', { kind: 'expectations', scenario }, expectationsWidth);
  }
  return step ? requirementNode(id, step, requirementWidth) : spacer(id);
};

const bottomNode = (parts: Parts, column: number) => {
  const id = `bottom:${String(column)}`;
  const isExpectations = parts.hasExpectations && column === parts.count - 1;
  const check = isExpectations ? undefined : parts.checks[column - 1];
  return check ? requirementNode(id, check, requirementWidth) : spacer(id);
};

/** The solid edges run along the top row; the dashed rail leaves the prompt, follows the checks and rises into the expectations. */
const graphEdges = ({ checks, hasExpectations, count }: Parts) => {
  const edges: Edge[] = [];
  for (let column = 1; column < count; column += 1) {
    edges.push(link(`top:${String(column - 1)}`, `top:${String(column)}`, solid));
  }
  const railEnd = hasExpectations ? count : count - 1;
  for (let column = 1; checks.length > 0 && column < railEnd; column += 1) {
    const from = column === 1 ? 'top:0' : `bottom:${String(column - 1)}`;
    const into =
      hasExpectations && column === count - 1
        ? `top:${String(column)}`
        : `bottom:${String(column)}`;
    edges.push(link(from, into, dashed));
  }
  return edges;
};

/** The scenario as nodes and edges; positions come from `layout`, once the nodes have been measured. */
export const buildGraph = (scenario: Scenario) => {
  const requirements = requirementNodes(scenario);
  const steps = requirements
    .filter((requirement) => requirement.scope === 'step')
    .toSorted((first, second) => (first.step ?? 0) - (second.step ?? 0));
  const checks = requirements.filter((requirement) => requirement.scope === 'check');
  const hasExpectations = (scenario.expectations?.length ?? 0) > 0;
  const count = 1 + Math.max(steps.length, checks.length) + (hasExpectations ? 1 : 0);
  const parts = { steps, checks, hasExpectations, count };
  const columns = Array.from({ length: count }, (_, column) => column);
  const nodes: CanvasNode[] = [
    { ...makeNode('region', 'region', { kind: 'region' }), zIndex: -1 },
    ...requirements
      .filter((requirement) => requirement.scope === 'run')
      .map((requirement) => requirementNode(`run:${requirement.id}`, requirement, runWidth)),
    ...columns.map((column) => topNode(scenario, parts, column)),
    ...(checks.length > 0 ? columns.map((column) => bottomNode(parts, column)) : []),
  ];
  return { nodes, edges: graphEdges(parts) };
};

const columnLeft = (column: number) =>
  column === 0
    ? originX
    : originX + promptWidth + columnGap + (column - 1) * (requirementWidth + columnGap);

const heightOf = (node: CanvasNode | undefined) => node?.measured?.height ?? 0;

/** Positions every node from the measured heights; returns the same array when nothing moved. */
export const layout = (nodes: CanvasNode[]): CanvasNode[] => {
  const runs = nodes.filter((node) => node.id.startsWith('run:'));
  const tops = nodes.filter((node) => node.id.startsWith('top:'));
  const bottoms = nodes.filter((node) => node.id.startsWith('bottom:'));
  const runHeight = Math.max(0, ...runs.map(heightOf));
  const firstRowY = runs.length === 0 ? labelBottom : labelBottom + runHeight + runToGraphGap;
  const secondRowY = firstRowY + Math.max(0, ...tops.map(heightOf)) + rowGap;
  let bottom = Math.max(...tops.map(heightOf), 0) + firstRowY;
  if (bottoms.length > 0) {
    bottom = secondRowY + Math.max(...bottoms.map(heightOf));
  }
  const right = (tops.at(-1)?.width ?? 0) + columnLeft(tops.length - 1);
  const runRight =
    runs.length === 0 ? 0 : originX + runs.length * runWidth + (runs.length - 1) * runGap;
  // The region starts at the inset and ends one inset past the content, so its size is the content's extent.
  const regionWidth = Math.max(right, runRight);
  const next = nodes.map((node): CanvasNode => {
    let { position } = node;
    const [kind, index] = node.id.split(':');
    if (kind === 'run') {
      position = {
        x: originX + runs.indexOf(node) * (runWidth + runGap),
        y: labelBottom,
      };
    } else if (kind === 'top') {
      position = { x: columnLeft(Number(index)), y: firstRowY };
    } else if (kind === 'bottom') {
      position = { x: columnLeft(Number(index)), y: secondRowY };
    } else {
      position = { x: regionInset, y: regionInset };
      return node.width === regionWidth && node.height === bottom
        ? node
        : { ...node, position, width: regionWidth, height: bottom };
    }
    return position.x === node.position.x && position.y === node.position.y
      ? node
      : { ...node, position };
  });
  return next.every((node, index) => node === nodes[index]) ? nodes : next;
};

export const applyChanges = (changes: NodeChange<CanvasNode>[], nodes: CanvasNode[]) =>
  layout(applyNodeChanges(changes, nodes));
