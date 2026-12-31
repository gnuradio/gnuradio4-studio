import { intersects, allocateWorkspaceId, type InstrumentWorkspace, type StudioLayoutSpec, type Placement, type StudioLayoutNode, type StudioPanelSpec } from '../../graph-document/model/studio-workspace';
import { normalizeStudioLayoutSpec } from '../../graph-document/model/studio-layout';
import { place, withPlacements, grid } from '../../graph-document/model/placement';

// A named application panel has no block owner. Give it a full row.
// Use the available width once, never reflow an authored canvas on resize.
export function initialPlacements(panels: StudioPanelSpec[], viewport: number): Placement[] {
  const rows: Placement[] = [];
  const available = Math.max(320, Math.min(8192, Math.floor(viewport / grid) * grid - grid * 2));
  const columns = Math.max(1, Math.min(3, Math.floor((available + grid) / 416)));
  let y = grid;
  let column = 0;
  let rowHeight = 0;
  function nextRow() {
    y += rowHeight + grid;
    column = rowHeight = 0;
  }
  for (const panel of panels) {
    if (!panel.visible) continue;
    const wide = panel.kind === 'visualization' && !!panel.bindings && !panel.nodeId;
    if (wide && column) nextRow();
    if (y > 32768) break;
    const cellWidth = wide ? available : Math.floor((available + grid) / columns / grid) * grid - grid;
    const simple = panel.kind === 'control' && panel.widgets.length <= 1;
    const width = simple ? Math.min(352, cellWidth) : cellWidth;
    const height = simple ? 160 : wide ? 480 : 320;
    rows.push({ panelId: panel.id, x: grid + column * (cellWidth + grid), y, width, height, hidden: false });
    rowHeight = Math.max(height, rowHeight);
    column++;
    if (wide || column === columns) nextRow();
  }
  return rows;
}

// Both layouts use the same row breaks, including full-width application panels.
export function autoDockedLayout(rows: Placement[], members: string[]): StudioLayoutSpec {
  const lines = new Map<number, StudioLayoutNode[]>();
  for (const row of rows) {
    const line = lines.get(row.y) ?? [];
    line.push({ kind: 'pane', panelId: row.panelId });
    lines.set(row.y, line);
  }
  const children = [...lines.values()].map((children): StudioLayoutNode => ({ kind: 'split', direction: 'row', children }));
  return normalizeStudioLayoutSpec({ version: 2, root: { kind: 'split', direction: 'column', children } }, members);
}

export function arrangeBoard(board: InstrumentWorkspace, available: StudioPanelSpec[], width: number) {
  const visible = new Set(available.map(panel => panel.id));
  const rows = initialPlacements(available.map(panel => ({ ...panel, visible: true })), width);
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
export function arrangeVisible(board: InstrumentWorkspace, panels: StudioPanelSpec[], width: number) {
  const members = new Set(board.placements.filter(row => !row.hidden).map(row => row.panelId));
  const selected = panels.filter(p => members.has(p.id));
  const rows = initialPlacements(selected.map(panel => ({ ...panel, visible: true })), width);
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
