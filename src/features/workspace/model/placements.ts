import { allocateWorkspaceId, type Placement, type StudioLayoutNode, type StudioPanelSpec } from '../../graph-document/model/studio-workspace';
import { grid } from '../../graph-document/model/placement';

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
    const width = wide ? available : Math.floor((available + grid) / columns / grid) * grid - grid;
    const height = wide ? 480 : panel.kind === 'visualization' && panel.bindings ? 416 : 320;
    rows.push({ panelId: panel.id, x: grid + column * (width + grid), y, width, height, hidden: false });
    rowHeight = Math.max(height, rowHeight);
    column++;
    if (wide || column === columns) nextRow();
  }
  return rows;
}

export function duplicateInstrument(panel: StudioPanelSpec, all: StudioPanelSpec[]): StudioPanelSpec {
  const copy = structuredClone(panel);
  copy.id = allocateWorkspaceId('panel', all);
  copy.title = (panel.title || panel.id) + ' copy';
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
