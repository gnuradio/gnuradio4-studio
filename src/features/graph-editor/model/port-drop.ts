import type { RenderedPort } from '../../ports/model/types';
import { normalizeTypeName } from '../../ports/model/typeColors';
import type { EditorGraphEdge, GraphPoint } from './types';

export type PortSide = 'left' | 'right' | 'top' | 'bottom';

const GAP_PX = 48;
/** How far outside a port, in screen pixels, a drop still counts as on it. */
const CATCH_PX = 24;

type Rect = { left: number; top: number; right: number; bottom: number };

/** The index of the port closest to the pointer, if any is within reach. */
export function nearestPort(x: number, y: number, ports: Rect[]): number {
  let nearest = -1;
  let best = CATCH_PX;
  ports.forEach((port, index) => {
    const distance = Math.hypot(Math.max(port.left - x, 0, x - port.right), Math.max(port.top - y, 0, y - port.bottom));
    if (distance <= best) {
      nearest = index;
      best = distance;
    }
  });
  return nearest;
}

export function arePortTypesMismatched(sourceType?: string, targetType?: string): boolean {
  const source = normalizeTypeName(sourceType);
  const target = normalizeTypeName(targetType);

  if (!source || !target) {
    return false;
  }

  if (source === 'wildcard' || target === 'wildcard') {
    return false;
  }

  return source !== target;
}

/** The first unconnected input of the dropped block that accepts the output's type. */
export function findInputForOutput(
  outputType: string | undefined,
  instanceId: string,
  inputs: RenderedPort[],
  edges: EditorGraphEdge[],
): string | undefined {
  const taken = new Set(
    edges.filter((edge) => edge.targetInstanceId === instanceId).map((edge) => edge.targetPort),
  );

  return inputs.find(
    (port) =>
      port.connectable && port.portId && !taken.has(port.portId) && !arePortTypesMismatched(outputType, port.typeName),
  )?.portId;
}

/** Top-left position that puts a block just outside the port, so it does not cover the source block. */
export function positionBesidePort(
  port: { left: number; top: number; right: number; bottom: number },
  side: PortSide,
  size: { width: number; height: number },
): GraphPoint {
  const centerX = (port.left + port.right) / 2;
  const centerY = (port.top + port.bottom) / 2;

  switch (side) {
    case 'left':
      return { x: port.left - GAP_PX - size.width, y: centerY - size.height / 2 };
    case 'right':
      return { x: port.right + GAP_PX, y: centerY - size.height / 2 };
    case 'top':
      return { x: centerX - size.width / 2, y: port.top - GAP_PX - size.height };
    case 'bottom':
      return { x: centerX - size.width / 2, y: port.bottom + GAP_PX };
  }
}

type Box = GraphPoint & { width: number; height: number };

/** Slides the position along the port's edge until the block no longer covers another one. */
export function clearOfBlocks(
  position: GraphPoint,
  side: PortSide,
  size: { width: number; height: number },
  blocks: Box[],
): GraphPoint {
  const axis = side === 'left' || side === 'right' ? 'y' : 'x';
  const length = axis === 'y' ? 'height' : 'width';
  let next = position;

  for (;;) {
    const hit = blocks.find(
      (block) =>
        next.x < block.x + block.width &&
        block.x < next.x + size.width &&
        next.y < block.y + block.height &&
        block.y < next.y + size.height,
    );
    if (!hit) return next;
    next = { ...next, [axis]: hit[axis] + hit[length] + GAP_PX / 2 };
  }
}
