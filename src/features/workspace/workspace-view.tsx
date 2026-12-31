import { InstrumentPane } from '../../components/instrument-pane';
import { LayoutDropTarget as DropTarget } from './layout-drag-drop';
import { edgeDropCollisionDetection } from './layout-drop-collision';
import { LayoutSplitGroup } from './layout-split-group';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
  type DragCancelEvent,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { Panel, Separator } from 'react-resizable-panels';
import { useState } from 'react';
import type {
  StudioLayoutNode,
  StudioLayoutSpec,
  StudioPanelSpec,
  StudioPlotPaletteSpec,
} from '../graph-document/model/studio-workspace';
import type { SplitDropPosition } from '../graph-document/model/studio-layout';
import type { ReactNode } from 'react';
import type { SplitNodePath } from '../graph-document/model/studio-layout';
import type { ResolvedControlWidget } from '../control-panels/control-panel-binding-resolution';
export type WorkspacePanelViewModel = {
  graph?: import('../application/runtime/named-bindings').BindingGraph;
  panel: StudioPanelSpec;
  studioPlotPalettes?: readonly StudioPlotPaletteSpec[];
  nodePanelTitle?: string;
  nodeDisplayName?: string;
  nodeBlockTypeId?: string;
  producerStream?: import('../graph-editor/runtime/producer-contracts').ProducerStream;
  expressionFields?: string[];
  nodeParameters?: Readonly<Record<string, string | number | boolean | null>>;
  controlWidgets?: readonly ResolvedControlWidget[];
  bindingStatus?: 'unsupported' | 'unconfigured' | 'configured' | 'invalid';
  bindingTransport?: string;
  bindingEndpoint?: string;
  bindingShowEndpointInUi?: boolean;
  bindingUpdateMs?: number;
  bindingSampleRate?: number;
  bindingChannels?: number;
  bindingBufferMs?: number;
  source?: import('../runtime-session/model/stream-identity').StreamSource;
  bindingSessionId?: string;
  submittedPlot?: boolean;
  bindingParameters?: Record<string, string>;
  bindingReason?: string;
};

type Mounted = ReturnType<typeof import('../application/plan-instruments').planInstruments>;

export type WorkspaceViewProps = {
  design?: boolean;
  mounted: Mounted;
  highlight?: { target: string; side: SplitDropPosition };
  layout: StudioLayoutSpec;
  onSplitDrop?: (draggedPanelId: string, targetPanelId: string, position: SplitDropPosition) => void;
  onSplitSizesChange?: (splitPath: SplitNodePath, sizes: number[]) => void;
  onDetach?: (id: string) => void;
};

const MIN_WORKSPACE_LAYOUT_HEIGHT_PX = 240;

function countVisibleLayoutRows(
  node: StudioLayoutNode,
  mounted: Mounted,
): number {
  if (node.kind === 'pane') {
    return mounted.has(node.panelId) ? 1 : 0;
  }

  const childRows = node.children
    .map((child) => countVisibleLayoutRows(child, mounted))
    .filter((rowCount) => rowCount > 0);

  if (childRows.length === 0) {
    return 0;
  }

  return node.direction === 'column'
    ? childRows.reduce((sum, rowCount) => sum + rowCount, 0)
    : Math.max(...childRows);
}


function LayoutTreePaneNode({ id, live, activeDragPanelId, onDetach, edge }: {
  edge?: SplitDropPosition;
  id: string;
  live: { title: string; content: ReactNode };
  activeDragPanelId: string | null;
  onDetach?: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef } = useDraggable({
    id,
    data: {
      panelId: id,
    },
  });

  return (
    <div ref={setNodeRef} className="relative h-full min-h-0 min-w-0">
      <div data-instrument={id} tabIndex={-1} className="flex h-full min-h-0 flex-col">
        <InstrumentPane title={
          <button type="button" {...listeners} {...attributes} className="instrument-grip"
            aria-label={'Move ' + live.title} title="Drag to an edge of another pane">
            <span aria-hidden>⠿</span><span className="truncate">{live.title}</span>
          </button>
        } action={onDetach && <button type="button" className="instrument-detach" aria-label={'Detach ' + live.title}
            title="Detach instrument" onClick={() => onDetach(id)}>↗</button>}
        >{live.content}</InstrumentPane>
      </div>
      {edge && <div className={'library-edge ' + edge} />}
      <DropTarget position="left" targetPanelId={id} activeDragPanelId={activeDragPanelId} />
      <DropTarget position="right" targetPanelId={id} activeDragPanelId={activeDragPanelId} />
      <DropTarget position="top" targetPanelId={id} activeDragPanelId={activeDragPanelId} />
      <DropTarget position="bottom" targetPanelId={id} activeDragPanelId={activeDragPanelId} />
    </div>
  );
}

function renderLayoutTreeNode({
  node,
  nodePath,
  mounted,
  highlight,
  activeDragPanelId,
  onSplitSizesChange,
  onDetach,
}: Pick<WorkspaceViewProps, 'mounted' | 'highlight' | 'onSplitSizesChange' | 'onDetach'> & {
  node: StudioLayoutNode;
  nodePath: readonly number[];
  activeDragPanelId: string | null;
}): ReactNode {
  if (node.kind === 'pane') {
    const live = mounted.get(node.panelId);
    return live ? <LayoutTreePaneNode id={node.panelId} live={live}
      edge={highlight?.target === node.panelId ? highlight.side : undefined}
      activeDragPanelId={activeDragPanelId} onDetach={onDetach} /> : null;
  }

  const children: Array<{ key: string; index: number; node: ReactNode }> = node.children
    .map((child: StudioLayoutNode, index: number) => ({
      key: `${node.direction}:${index}`,
      index,
      node: renderLayoutTreeNode({
        node: child,
        nodePath: [...nodePath, index],
        mounted,
        highlight,
        activeDragPanelId,
        onSplitSizesChange,
        onDetach,
      }),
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
  const groupDirection = node.direction === 'row' ? 'horizontal' : 'vertical';
  const splitKey = nodePath.length === 0 ? 'root' : nodePath.join('-');
  const childIds = children.map((_, index) => `split-${splitKey}-child-${index}`);
  const defaultLayout = Object.fromEntries(
    childIds.map((childId, index) => [childId, percentSizes[index]]),
  );
  const groupChildren: ReactNode[] = [];
  children.forEach((child, index) => {
    groupChildren.push(
      <Panel key={`panel-${child.key}`} id={childIds[index]} defaultSize={percentSizes[index]} minSize="5%" className="min-h-0 min-w-0">
        {child.node}
      </Panel>,
    );
    if (index < children.length - 1) {
      groupChildren.push(
        <Separator
          key={`separator-${child.key}`}
          className={
            node.direction === 'row'
              ? 'w-1.5 shrink-0 self-stretch cursor-col-resize rounded-sm bg-slate-800/55 hover:bg-emerald-500/28 active:bg-emerald-500/38 transition-colors flex items-center justify-center'
              : 'h-1.5 shrink-0 self-stretch cursor-row-resize rounded-sm bg-slate-800/55 hover:bg-emerald-500/28 active:bg-emerald-500/38 transition-colors flex items-center justify-center'
          }
        >
          <span
            className={
              node.direction === 'row'
                ? 'h-10 w-[2px] rounded bg-slate-300/40'
                : 'h-[2px] w-10 rounded bg-slate-300/40'
            }
          />
        </Separator>,
      );
    }
  });

  return (
    <LayoutSplitGroup
      orientation={groupDirection}
      className={splitClass}
      defaultLayout={defaultLayout}
      onUserResize={(layoutMap) => {
        if (!onSplitSizesChange) {
          return;
        }
        const layoutSizes = childIds.map((childId, index) => {
          const value = layoutMap[childId];
          if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
            return value;
          }
          return percentSizes[index];
        });
        const nextSizes = [...splitSizes];
        children.forEach((child, index) => {
          nextSizes[child.index] = layoutSizes[index] * totalSplitSize / 100;
        });
        onSplitSizesChange([...nodePath], nextSizes);
      }}
    >
      {groupChildren}
    </LayoutSplitGroup>
  );
}

export function WorkspaceView({
  design,
  mounted,
  highlight,
  layout,
  onSplitDrop,
  onSplitSizesChange,
  onDetach,
}: WorkspaceViewProps) {
  const [activeDragPanelId, setActiveDragPanelId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 3,
      },
    }),
  );
  const minimumLayoutHeightPx = Math.max(
    MIN_WORKSPACE_LAYOUT_HEIGHT_PX,
    countVisibleLayoutRows(layout.root, mounted) * 208,
  );
  const tree = renderLayoutTreeNode({
    node: layout.root,
    mounted,
    highlight,
    nodePath: [],
    activeDragPanelId,
    onSplitSizesChange,
    onDetach,
  });

  const handleDragStart = (event: DragStartEvent) => {
    const panelId = event.active.data.current?.panelId;
    if (typeof panelId !== 'string' || panelId.length === 0) {
      setActiveDragPanelId(null);
      return;
    }
    setActiveDragPanelId(panelId);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const draggedPanelId = event.active.data.current?.panelId;
    const targetPanelId = event.over?.data.current?.targetPanelId;
    const position = event.over?.data.current?.position as SplitDropPosition | undefined;
    setActiveDragPanelId(null);

    if (
      typeof draggedPanelId !== 'string' ||
      typeof targetPanelId !== 'string' ||
      typeof position !== 'string'
    ) {
      return;
    }
    if (draggedPanelId === targetPanelId) {
      return;
    }
    onSplitDrop?.(draggedPanelId, targetPanelId, position);
  };
  const handleDragCancel = (_event: DragCancelEvent) => {
    setActiveDragPanelId(null);
  };

  if (!tree) return design ? null : <div className="p-6 text-sm">No visible instruments in this tab.</div>;

  return (
    <div className="h-full w-full p-1 overflow-auto">
      <div
        className="min-h-full flex flex-col"
        style={{ height: `${minimumLayoutHeightPx}px` }}
      >
        <DndContext
          sensors={sensors}
          collisionDetection={edgeDropCollisionDetection}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <div className="min-h-0 flex-1">{tree}</div>
          <DragOverlay>
            {activeDragPanelId ? (
              <div className="rounded border border-emerald-500/70 bg-slate-900/90 px-2 py-1 text-xs text-slate-100 shadow-lg">
                {activeDragPanelId}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>
    </div>
  );
}
