import { normalizeStudioLayoutSpec } from './studio-layout';
import { intersects, type InstrumentWorkspace, type Placement } from './studio-workspace';

export const grid = 16;

// Both modes use the same membership and visibility. Hiding or moving a
// floating frame must never reorder or discard its saved split panes.
export function withPlacements(board: InstrumentWorkspace, placements: Placement[]): InstrumentWorkspace {
  if (!board.dockedLayout) return { ...board, placements };
  const dockedLayout = normalizeStudioLayoutSpec(board.dockedLayout, placements.map(p => p.panelId));
  return { ...board, placements, dockedLayout };
}

export function constrain(p: Placement, snap: boolean): Placement {
  const unit = snap ? grid : 1;
  const limit = (value: number, min = 0, max = 32768) =>
    Math.max(min, Math.min(max, Math.round(value / unit) * unit));
  return { ...p, x: limit(p.x), y: limit(p.y), width: limit(p.width, 240, 8192), height: limit(p.height, 160, 8192) };
}

// Reserve hidden rectangles too, so showing one never displaces another.
export function place(board: InstrumentWorkspace, panelId: string, point?: { x: number; y: number }) {
  const others = board.placements.filter(p => p.panelId !== panelId);
  const previous = board.placements.find(p => p.panelId === panelId);
  const start = previous ?? { panelId, x: grid, y: grid, width: 480, height: 320 };
  const next = constrain({ ...start, ...point, hidden: false }, Boolean(point && board.snap));
  if (!board.overlap || (!point && !previous)) {
    // Check bottom edges in order. A full canvas refuses the drop.
    for (const row of [...others].sort((a,b) => a.y + a.height - b.y - b.height)) {
      if (intersects(row, next)) next.y = row.y + row.height + grid;
    }
    if (next.y > 32768) return board;
  }
  return withPlacements(board, [...others, next]);
}
