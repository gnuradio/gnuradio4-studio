import { intersects, allocateWorkspaceId, type InstrumentWorkspace, type StudioLayoutSpec, type Placement, type StudioLayoutNode, type StudioPanelSpec } from '../../graph-document/model/studio-workspace';
import { normalizeStudioLayoutSpec } from '../../graph-document/model/studio-layout';
import { place, withPlacements, grid } from '../../graph-document/model/placement';

import { allocate, instrumentSize, roundUp } from './instrument-sizing';

type Tile = ReturnType<typeof instrumentSize> & { id: string };

// Preserve input order. A run of compact instruments can share a column
// alongside a growing plot. Use the same geometry to seed split panes.
export function initialPlacements(panels: StudioPanelSpec[], viewport: number, height = 720, docked = false): Placement[] {
  const space = (pixels: number) => Math.min(8192, grid * (Math.floor(pixels / grid) - 2));
  const width = Math.max(240, space(viewport));
  const visible = panels.filter(p => p.visible);
  const tiles = visible.map(panel => {
    const size = instrumentSize(panel);
    // Small native plots can share a row when the window has little height.
    // Keep the larger preference for manual placement and external views.
    const compact = docked && width < 816 && panel.kind !== 'control' && !panel.bindings &&
      ['series', 'series2d', 'histogram', 'waterfall'].includes(panel.kind);
    // A single floating plot should leave room to add another instrument.
    const singlePlot = !docked && visible.length === 1 &&
      ['series', 'series2d', 'histogram', 'waterfall', 'image'].includes(panel.kind);
    return { id: panel.id, ...size, ...(singlePlot ? { expandX: false, expandY: false } : {}), minWidth: compact ? 240 : size.minWidth };
  });
  const lines: Tile[][][] = [];
  let line: Tile[][] = [];
  let occupied = 0;
  for (const tile of tiles) {
    const last = line[line.length - 1];
    const compact = !tile.expandX && !tile.expandY;
    if (compact && last && !last[0].expandX && !last[0].expandY &&
        line.some(column => column[0].expandY) &&
        occupied + tile.minWidth - last[0].minWidth <= width &&
        last.reduce((n, t) => n + t.height + grid, tile.height) <= space(height)) {
      occupied += Math.max(0, tile.minWidth - last[0].minWidth);
      last.push(tile);
      continue;
    }
    // Avoid narrow plot slivers when a second row has room.
    const target = tile.expandX && tile.minWidth > 240 ? Math.max(width >= 1440 ? 464 : 400, tile.minWidth)
      : width < 816 ? tile.minWidth : Math.min(tile.width, Math.max(320, tile.minWidth));
    const cost = Math.min(width, target);
    if (!line.length || occupied + grid + cost > width) {
      line = [];
      lines.push(line);
      occupied = 0;
    }
    occupied += (line.length ? grid : 0) + cost;
    line.push([tile]);
  }
  const rows = lines.map(columns => {
    const widths = allocate(columns.map(column => ({
      min: Math.min(width, Math.max(...column.map(t => t.minWidth))),
      preferred: Math.max(...column.map(t => t.width)), expand: column[0].expandX,
    })), width);
    const demand = columns.map((column, i) => ({
      min: column.reduce((n,t) => n + t.minHeight + grid, -grid),
      preferred: column.reduce((n,t) => n + grid + (t.aspectRatio
        ? Math.max(t.minHeight, roundUp((widths[i] - 2) / t.aspectRatio + 28)) : t.height), -grid),
      expand: column[0].expandY,
    }));
    return { columns, widths, demand, min: Math.max(...demand.map(d => d.min)),
      preferred: Math.max(...demand.map(d => d.preferred)), expand: demand.some(d => d.expand) };
  });
  const heights = allocate(rows, space(height));
  const result: Placement[] = [];
  let top = grid;
  rows.forEach(({ columns, widths, demand }, index) => {
    let x = grid;
    columns.forEach((column, i) => {
      let y = top;
      const sizes = allocate(column.map(t => ({ min: t.minHeight, preferred: column.length === 1
        ? demand[i].preferred : t.height, expand: t.expandY })), heights[index]);
      column.forEach((tile, j) => {
        if (y <= 32768) result.push({ panelId: tile.id, x, y, width: widths[i], height: sizes[j], hidden: false });
        y += sizes[j] + grid;
      });
      x += widths[i] + grid;
    });
    top += heights[index] + grid;
  });
  return result;
}

// Each line starts at the left margin. Stacked tiles share an x coordinate.
export function autoDockedLayout(rows: Placement[], members: string[]): StudioLayoutSpec {
  const lines: Placement[][][] = [];
  for (const p of rows) {
    if (!lines.length || p.x === grid && lines[lines.length - 1]![0][0].y !== p.y) lines.push([]);
    const line = lines[lines.length - 1]!;
    if (line[line.length - 1]?.[0].x !== p.x) line.push([]);
    line[line.length - 1]!.push(p);
  }
  const children = lines.map((line): StudioLayoutNode => ({
    kind: 'split', direction: 'row', sizes: line.map(c => c[0].width),
    children: line.map(column => ({
      kind: 'split', direction: 'column', sizes: column.map(p => p.height),
      children: column.map(p => ({ kind: 'pane', panelId: p.panelId })),
    })),
  }));
  const sizes = lines.map(line => Math.max(...line.map(c => c.reduce((n,p) => n + p.height + grid, -grid))));
  return normalizeStudioLayoutSpec({ version: 2, root: { kind: 'split', direction: 'column', children, sizes } }, members);
}

export function arrangeBoard(board: InstrumentWorkspace, available: StudioPanelSpec[], width: number, height?: number) {
  const visible = new Set(available.map(panel => panel.id));
  const rows = initialPlacements(available.map(panel => ({ ...panel, visible: true })), width, height, board.mode === 'docked');
  if (rows.length !== available.length) return;
  if (board.mode === 'docked') {
    // Preserve authored floating positions when arranging the split panes.
    if (!board.placements.length) return { ...board, placements: rows,
      dockedLayout: autoDockedLayout(rows, rows.map(p => p.panelId)) };
    const existing = new Set(board.placements.map(p => p.panelId));
    let next = { ...board, placements: board.placements.map(p => ({ ...p, hidden: !visible.has(p.panelId) })) };
    for (const row of rows) {
      if (!existing.has(row.panelId)) next = place(next, row.panelId);
    }
    if (next.placements.filter(p => !p.hidden).length !== rows.length) return;
    return { ...next, dockedLayout: autoDockedLayout(rows, next.placements.map(p => p.panelId)) };
  }
  // Inactive and empty instruments still need reserved rectangles.
  let next: InstrumentWorkspace = { ...board, dockedLayout: undefined, placements: rows };
  for (const p of board.placements) {
    if (visible.has(p.panelId)) continue;
    next = place(next, p.panelId);
    const reserved = next.placements[next.placements.length - 1];
    if (reserved?.panelId !== p.panelId) return;
    reserved.hidden = true;
  }
  return withPlacements(board, next.placements);
}

export function duplicateInstrument(panel: StudioPanelSpec, all: StudioPanelSpec[], label = panel.title || panel.nodeId || panel.id): StudioPanelSpec {
  const copy = structuredClone(panel);
  copy.id = allocateWorkspaceId('panel', all);
  const base = label.replace(/ copy(?: \d+)?$/, '') + ' copy';
  copy.title = base;
  let index = 2;
  while (all.some(p => p.title === copy.title)) copy.title = base + ' ' + index++;
  copy.visible = true;
  if (copy.kind !== 'control') delete copy.linkGroup;
  copy.previewOnCanvas = false;
  if (copy.kind === 'control') {
    const used = all.flatMap(item => item.kind === 'control' ? item.widgets : []);
    const ids = new Map<string,string>();
    for (const widget of copy.widgets) {
      const fresh = allocateWorkspaceId('widget', used);
      ids.set(widget.id, fresh);
      widget.id = fresh;
      used.push(widget);
    }
    function remap(node: StudioLayoutNode) {
      if (node.kind === 'pane') node.panelId = ids.get(node.panelId) ?? node.panelId;
      else node.children.forEach(remap);
    }
    if (copy.widgetLayout) {
      remap(copy.widgetLayout.root);
      if (copy.widgetLayout.activePanelId) copy.widgetLayout.activePanelId = ids.get(copy.widgetLayout.activePanelId);
    }
  }
  return copy;
}

// Only reflow visible frames. Hidden and inactive members keep their rectangles,
// including their reserved space on a canvas that disallows overlap.
export function arrangeVisible(board: InstrumentWorkspace, panels: StudioPanelSpec[], width: number, height?: number) {
  const members = new Set(board.placements.filter(row => !row.hidden).map(row => row.panelId));
  const selected = panels.filter(p => members.has(p.id));
  const rows = initialPlacements(selected.map(panel => ({ ...panel, visible: true })), width, height, board.mode === 'docked');
  if (!rows.length || rows.length !== selected.length) return;
  if (board.mode === 'docked') {
    return { ...board, dockedLayout: autoDockedLayout(rows, board.placements.map(row => row.panelId)) };
  }
  const arranged = new Map(rows.map(row => [row.panelId, row]));
  if (!board.overlap) {
    const reserved = board.placements.filter(row => !arranged.has(row.panelId));
    for (const row of rows) {
      for (const other of reserved.sort((a, b) => a.y + a.height - b.y - b.height)) {
        if (intersects(row, other)) row.y = other.y + other.height + grid;
      }
      if (row.y > 32768) return;
      reserved.push(row);
    }
  }
  return { ...board, placements: board.placements.map(row => arranged.get(row.panelId) ?? row) };
}

// Search each existing bottom edge for the first gap wide enough. Hidden
// frames remain reserved, even on boards permitting deliberate overlap.
export function insertInstrument(board: InstrumentWorkspace, panel: StudioPanelSpec, viewport: number, height: number,
  point?: { x: number; y: number }) {
  const size = instrumentSize(panel);
  const width = Math.max(240, Math.min(size.width, grid * (Math.floor(viewport / grid) - 2)));
  const rows = board.placements.filter(row => row.panelId !== panel.id);
  const initial = { panelId: panel.id, x: grid, y: grid, width, hidden: false,
    height: Math.max(size.minHeight, Math.min(size.height, grid * (Math.floor(height / grid) - 2))) };
  if (point) return place({ ...board, placements: [...rows, initial] }, panel.id, point);
  const sorted = [...rows].sort((a,b) => a.x - b.x);
  const edges = new Set([grid, ...rows.map(row => roundUpPosition(row.y + row.height + grid))]);
  for (const y of [...edges].sort((a,b) => a - b)) {
    if (y > 32768) break;
    const next = { ...initial, y };
    for (const row of sorted) {
      if (intersects(row, next)) next.x = roundUpPosition(row.x + row.width + grid);
    }
    if (next.x + width <= viewport || next.x === grid)
      return withPlacements(board, [...rows, next]);
  }
  return board;
}

function roundUpPosition(value: number) {
  return Math.ceil(value / grid) * grid;
}
