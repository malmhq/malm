import { useNodes, useStore, useViewport } from '@xyflow/react';

import type { CanvasNode } from '#/features/evaluation-detail/canvas/canvas-layout';

/** Figma's minimap: 168 x 72, content scaled to at most 0.09 and inset 8 by 4, the viewport as a lighter box. */
const mapWidth = 168;
const mapHeight = 72;
const insetX = 8;
const insetY = 4;
const maxScale = 0.09;

export const CanvasMinimap = () => {
  const nodes = useNodes<CanvasNode>();
  const { x, y, zoom } = useViewport();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const region = nodes.find((node) => node.id === 'region');
  const right = (region?.position.x ?? 0) + (region?.width ?? 0);
  const bottom = (region?.position.y ?? 0) + (region?.height ?? 0);
  const scale = Math.min(
    maxScale,
    right === 0 ? maxScale : (mapWidth - 2 * insetX) / right,
    bottom === 0 ? maxScale : (mapHeight - 2 * insetY) / bottom,
  );
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute right-4 bottom-4 z-10 hidden rounded-md bg-background md:block"
      height={mapHeight}
      width={mapWidth}
    >
      <rect
        fill="var(--muted-subtle)"
        height={(height / zoom) * scale}
        rx={2}
        width={(width / zoom) * scale}
        x={insetX + (-x / zoom) * scale}
        y={insetY + (-y / zoom) * scale}
      />
      {nodes
        .filter((node) => node.data.kind !== 'region' && node.data.kind !== 'spacer')
        .map((node) => (
          <rect
            className="fill-muted-foreground"
            height={(node.measured?.height ?? 0) * scale}
            key={node.id}
            opacity={0.22}
            rx={1}
            width={(node.width ?? 0) * scale}
            x={insetX + node.position.x * scale}
            y={insetY + node.position.y * scale}
          />
        ))}
    </svg>
  );
};
