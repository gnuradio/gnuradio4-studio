import type { InstrumentSizing } from '../../../../sdk/extension';
import type { StudioPanelSpec } from '../../graph-document/model/studio-workspace';
import { grid } from '../../graph-document/model/placement';
import { panelExtension } from './panel-extensions';

function content(panel: StudioPanelSpec): InstrumentSizing {
  if (panel.kind === 'control') {
    const count = panel.widgets.length;
    return { minWidth: 222, preferredWidth: count <= 1 ? 286 : 350,
      minHeight: Math.min(192, 48 * count + 8), preferredHeight: Math.min(680, 49 * count + 8) };
  }
  const hints = panelExtension(panel.visualizationId)?.sizing;
  if (hints) return hints;
  if (panel.kind === 'scalar' || panel.kind === 'status')
    return { minWidth: 144, preferredWidth: 254, minHeight: 60, preferredHeight: 108 };
  const legacyApp = panel.kind === 'visualization' && panel.bindings && !panel.nodeId;
  const dense = ['waterfall', 'histogram', 'image'].includes(panel.kind);
  return { minWidth: legacyApp ? 960 : 340, preferredWidth: legacyApp ? 1024 : 590,
    minHeight: dense ? 218 : 164, preferredHeight: legacyApp ? 452 : dense ? 372 : 292,
    expandX: true, expandY: true };
}

export const roundUp = (n: number) => Math.min(8192, Math.ceil(n / grid) * grid);
export function instrumentSize(panel: StudioPanelSpec) {
  const size = content(panel);
  // The existing document format has a floor for floating frames. Docked
  // panes and the content itself can still use smaller sizes.
  const minWidth = roundUp(Math.max(240, size.minWidth + 2));
  const minHeight = roundUp(Math.max(160, size.minHeight + 28));
  return {
    ...size, minWidth, minHeight,
    dockMinWidth: Math.min(208, size.minWidth + 2), dockMinHeight: Math.min(230, Math.max(72, size.minHeight + 28)),
    width: Math.max(minWidth, roundUp(size.preferredWidth + 2)),
    height: Math.max(minHeight, roundUp(size.preferredHeight + 28)),
  };
}

type Demand = { min: number; preferred: number; expand?: boolean };

// Allocate in grid units. Compress the flexible part of preferred sizes
// first, then give surplus to the instruments that can use it.
export function allocate(items: Demand[], available: number) {
  const budget = Math.floor(available / grid) - items.length + 1;
  const minimum = items.reduce((n, item) => n + item.min / grid, 0);
  const ideal = items.reduce((n, item) => n + item.preferred / grid, 0);
  const fraction = Math.max(0, Math.min(1, (budget - minimum) / (ideal - minimum || 1)));
  const extra = Math.max(0, budget - ideal) / (items.filter(item => item.expand).length || 1);
  let sum = 0;
  return items.map(item => {
    const previous = Math.round(sum);
    sum += (item.min + fraction * (item.preferred - item.min)) / grid + (item.expand ? extra : 0);
    return Math.min(8192, grid * (Math.round(sum) - previous));
  });
}

// Supply weights for unspecified dividers without touching persisted
// layouts. An explicit split always wins, including a manual 50/50 split.
export function dockMetrics(root: import('../../graph-document/model/studio-workspace').StudioLayoutNode,
  mounted: ReadonlyMap<string, { size: ReturnType<typeof instrumentSize> }>) {
  type Node = typeof root;
  function visit(node: Node): { node: Node; width: number; height: number; minimum: number; minWidth: number } {
    if (node.kind === 'pane') {
      const size = mounted.get(node.panelId)?.size;
      return { node, width: size?.width ?? 0, height: size?.height ?? 0,
        minimum: size?.dockMinHeight ?? 0,
        minWidth: size?.dockMinWidth ?? 0 };
    }
    const vertical = node.direction === 'column';
    const children = node.children.map(visit);
    const aggregate = (key: 'width' | 'height' | 'minimum' | 'minWidth', sum: boolean) => {
      const values = children.map(child => child[key]).filter(Boolean);
      return sum ? values.reduce((n,v) => n + v, 0) + Math.max(0, values.length - 1) * 6 : Math.max(0, ...values);
    };
    return {
      node: { ...node, children: children.map(child => child.node),
        sizes: node.sizes ?? children.map(child => (vertical ? child.height : child.width) || 1) },
      width: aggregate('width', !vertical), height: aggregate('height', vertical),
      minimum: aggregate('minimum', vertical), minWidth: aggregate('minWidth', !vertical),
    };
  }
  return visit(root);
}
