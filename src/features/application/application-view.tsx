import type { Values } from '../../../sdk/index';
import { LayoutSplitGroup } from '../workspace/layout-split-group';
import { type ReactNode } from 'react';
import { Panel, Separator } from 'react-resizable-panels';
import type { StudioLayoutSpec } from '../graph-document/model/studio-workspace';
import type { StudioLayoutNode } from '../graph-document/model/studio-workspace';
import { Freeform } from '../workspace/freeform';
import type { InstrumentWorkspace } from '../graph-document/model/studio-workspace';
import { planInstruments } from './plan-instruments';
import type { WorkspacePanelViewModel } from '../workspace/workspace-view';
import type { ExpressionBinding } from '../variables/model/types';

export type ApplicationViewProps = {
  locked?: boolean;
  onDetach?(id: string): void;
  board?: InstrumentWorkspace;
  mounted?: ReturnType<typeof planInstruments>;
  panelEntries: readonly WorkspacePanelViewModel[];
  layout: StudioLayoutSpec;
  executionState?: 'idle' | 'ready' | 'running' | 'stopped' | 'error';
  onSaveConfig?: (id: string, version: number, values: Values) => void;
  onUpdateVariableValue?: (variableName: string, binding: ExpressionBinding) => void;
};

const MIN_APPLICATION_PANEL_HEIGHT_PX = 260;
const MIN_APPLICATION_LAYOUT_HEIGHT_PX = 384;

function countVisibleLayoutRows(
  node: StudioLayoutNode,
  visibleEntryByPanelId: ReadonlyMap<string, WorkspacePanelViewModel>,
): number {
  if (node.kind === 'pane') {
    return visibleEntryByPanelId.has(node.panelId) ? 1 : 0;
  }

  const childRows = node.children
    .map((child) => countVisibleLayoutRows(child, visibleEntryByPanelId))
    .filter((rowCount) => rowCount > 0);

  if (childRows.length === 0) {
    return 0;
  }

  return node.direction === 'column'
    ? childRows.reduce((sum, rowCount) => sum + rowCount, 0)
    : Math.max(...childRows);
}

export function ApplicationView({ locked, onDetach, board, mounted, panelEntries, layout, ...runtime }: ApplicationViewProps) {
  const placed = new Set(board?.placements.filter(p => !p.hidden).map(p => p.panelId));
  const visibleEntries = panelEntries.filter(({ panel }) => board ? placed.has(panel.id) : panel.visible);
  const instruments = mounted ?? planInstruments(visibleEntries, runtime);
  if (board) return <Freeform board={board} design={false} instruments={instruments}
    select={() => {}} move={() => {}} drop={() => {}} />;
  const visibleEntryByPanelId = new Map(visibleEntries.map((entry) => [entry.panel.id, entry]));
  const renderedPanelIds = new Set<string>();

  const renderLayoutNode = (node: StudioLayoutNode, nodePath: readonly number[] = []): ReactNode => {
    if (node.kind === 'pane') {
      const entry = visibleEntryByPanelId.get(node.panelId);
      if (!entry) {
        return null;
      }
      if (renderedPanelIds.has(entry.panel.id)) {
        return null;
      }
      renderedPanelIds.add(entry.panel.id);
      const instrument = instruments.get(entry.panel.id);
      return <div className="flex h-full flex-col" tabIndex={-1} data-instrument={entry.panel.id}>
        {onDetach && <header className="instrument-bar">
          <span className="truncate">{instrument?.title}</span>
          <button type="button" className="instrument-detach" aria-label={'Detach ' + instrument?.title}
            title="Detach instrument" onClick={() => onDetach(entry.panel.id)}>↗</button>
        </header>}
        <div className={onDetach ? 'instrument-body' : 'h-full'}>{instrument?.content}</div>
      </div>;
    }

    const children: Array<{ key: string; index: number; node: ReactNode }> = node.children
      .map((child, index) => ({
        key: `${node.direction}:${index}`,
        index,
        node: renderLayoutNode(child, [...nodePath, index]),
      }))
      .filter((item) => item.node !== null);

    if (children.length === 0) {
      return null;
    }

    if (children.length === 1) {
      return children[0].node;
    }

    const splitClass =
      node.direction === 'row'
        ? 'flex flex-row min-h-0 min-w-0 h-full w-full'
        : 'flex flex-col min-h-0 min-w-0 h-full w-full';
    const splitSizes =
      node.sizes &&
      node.sizes.length === node.children.length &&
      node.sizes.every((size) => typeof size === 'number' && Number.isFinite(size) && size > 0)
        ? node.sizes
        : Array.from({ length: node.children.length }, () => 1);
    const visibleSizes = children.map((child) => splitSizes[child.index]);
    const totalSplitSize = visibleSizes.reduce((sum, size) => sum + size, 0) || children.length;
    const percentSizes = visibleSizes.map((size) => (size / totalSplitSize) * 100);
    const splitKey = nodePath.length === 0 ? 'root' : nodePath.join('-');
    const childIds = children.map((_, index) => `app-split-${splitKey}-child-${index}`);
    const defaultLayout = Object.fromEntries(childIds.map((childId, index) => [childId, percentSizes[index]]));
    const groupChildren: ReactNode[] = [];
    children.forEach((child, index) => {
      groupChildren.push(
        <Panel key={`panel-${child.key}`} id={childIds[index]} defaultSize={percentSizes[index]} minSize="5%" className="min-h-0 min-w-0">
          {child.node}
        </Panel>,
      );
      if (index < children.length - 1) {
        groupChildren.push(
          <Separator disabled={locked}
            key={`separator-${child.key}`}
            className={
              node.direction === 'row'
                ? 'mx-1 w-3 shrink-0 self-stretch rounded-sm bg-slate-800/50'
                : 'my-1 h-3 shrink-0 self-stretch rounded-sm bg-slate-800/50'
            }
          />,
        );
      }
    });

    return (
      <LayoutSplitGroup orientation={node.direction === 'row' ? 'horizontal' : 'vertical'} className={splitClass} defaultLayout={defaultLayout}>
        {groupChildren}
      </LayoutSplitGroup>
    );
  };

  const renderedLayout = renderLayoutNode(layout.root);
  const minimumLayoutHeightPx = Math.max(
    MIN_APPLICATION_LAYOUT_HEIGHT_PX,
    countVisibleLayoutRows(layout.root, visibleEntryByPanelId) * MIN_APPLICATION_PANEL_HEIGHT_PX,
  );

  if (!renderedLayout) {
    return (
      <div className="h-full w-full p-6 text-sm text-slate-400">
        No visible panels.
      </div>
    );
  }

  return (
    <div className="h-full w-full p-3 overflow-auto">
      <div className="min-h-full" style={{ height: `${minimumLayoutHeightPx}px` }}>
        {renderedLayout}
      </div>
    </div>
  );
}
