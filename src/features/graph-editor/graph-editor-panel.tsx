import { executeStudioCommand, isTextEditingTarget, type StudioCommands } from '../../lib/commands/studio-commands';
import { useStudioCommands } from '../../lib/commands/use-studio-commands';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import {
  applyNodeChanges,
  Background,
  ReactFlow,
  SelectionMode,
  useReactFlow,
  useNodesInitialized,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type OnNodeDrag,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { getBlockDetails, type BlockDetails } from '../../lib/api/block-details';
import { useBlockCatalogQuery } from '../block-catalog/hooks/use-block-catalog-query';
import { resolveRenderedPorts } from '../ports/model/resolveRenderedPorts';
import type { RenderedPort, SchemaPort } from '../ports/model/types';
import type { EditorCatalogBlock, EditorGraphEdge, EditorGraphNode, FlowNodeData } from './model/types';
import { CATALOG_BLOCK_DRAG_MIME, catalogDrag } from './model/catalog-drag';
import { editorNodeIdentity } from './model/types';
import { getNodeExecutionMode, isLinearBypassableBlock } from './model/node-execution';
import { contextSelection, createSelectionCommands } from './model/selection-commands';
import {
  arePortTypesMismatched,
  clearOfBlocks,
  findInputForOutput,
  nearestPort,
  positionBesidePort,
  type PortSide,
} from './model/port-drop';
import { mergeFlowNodes } from './model/flow-node-reconciliation';
import { GraphContextMenu } from './graph-context-menu';
import {
  getVirtualRoutingBlockDetails,
  getVirtualRoutingCatalogBlocks,
  isNoteBlockType,
  isVirtualRoutingBlockType,
} from './model/virtual-routing';
import {
  buildBlockCardSummary,
  toCanonicalBlockDisplayName,
  toShortBlockName,
} from './model/presentation';
import { useEditorStore } from './store/editorStore';
import { GraphNode } from './graph-node';
import { captureGraphPng, copyPngToClipboard, downloadBlob } from './model/graph-screenshot';
import { isHttpTimeSeriesSink } from './runtime/http-time-series';

const nodeTypes = {
  gr4Node: GraphNode,
};

type FlowGraphNode = Node<FlowNodeData>;

function GraphCanvasControls({ getRoot }: { getRoot: () => HTMLElement | null }) {
  const flow = useReactFlow();
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  const screenshot = async (action: 'download' | 'copy') => {
    const root = getRoot();
    if (!root) return;
    try {
      const nodes = flow.getNodes();
      const blob = await captureGraphPng(root, nodes.length > 0 ? flow.getNodesBounds(nodes) : null);
      if (action === 'copy') {
        await copyPngToClipboard(blob);
        setCopied(true);
        clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => setCopied(false), 2000);
      } else downloadBlob(blob, 'graph.png');
    } catch (error) {
      window.alert(`Screenshot failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <>
    <div className="absolute bottom-3 left-3 z-20 overflow-hidden rounded-xl border border-slate-700/80 bg-slate-950/90 p-0.5 shadow-xl backdrop-blur">
      <div className="flex flex-col gap-1">
        <button
          type="button"
          title="Zoom in"
          onClick={() => executeStudioCommand('zoomIn')}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-100 transition-colors hover:border-slate-500 hover:bg-slate-800"
        >
          <span className="text-sm leading-none">+</span>
        </button>
        <button
          type="button"
          title="Zoom out"
          onClick={() => executeStudioCommand('zoomOut')}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-100 transition-colors hover:border-slate-500 hover:bg-slate-800"
        >
          <span className="text-sm leading-none">−</span>
        </button>
        <button
          type="button"
          title="Fit view"
          onClick={() => executeStudioCommand('fitView')}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-100 transition-colors hover:border-slate-500 hover:bg-slate-800"
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
            <path
              fill="currentColor"
              d="M3 2.5A.5.5 0 0 0 2.5 3v2a.5.5 0 0 0 1 0V3.5H5a.5.5 0 0 0 0-1H3Zm8 0a.5.5 0 0 0 0 1h1.5V5a.5.5 0 0 0 1 0V3a.5.5 0 0 0-.5-.5H11ZM2.5 11v2A.5.5 0 0 0 3 13.5h2a.5.5 0 0 0 0-1H3.5V11a.5.5 0 0 0-1 0Zm11 0v1.5H12a.5.5 0 0 0 0 1h2a.5.5 0 0 0 .5-.5v-2a.5.5 0 0 0-1 0ZM5.25 5.25l-.94-.94A.5.5 0 0 0 3.5 4.66l.94.94a.5.5 0 1 0 .71-.71Zm5.5 0a.5.5 0 0 0 .71.71l.94-.94a.5.5 0 1 0-.71-.71l-.94.94ZM4.67 12.5l-.94.94a.5.5 0 1 0 .71.71l.94-.94a.5.5 0 1 0-.71-.71Zm6.66 0a.5.5 0 0 0-.71.71l.94.94a.5.5 0 1 0 .71-.71l-.94-.94Z"
            />
          </svg>
        </button>
        <button
          type="button"
          title="Save graph as PNG"
          onClick={() => void screenshot('download')}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-100 transition-colors hover:border-slate-500 hover:bg-slate-800"
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 5.5A1.5 1.5 0 0 1 3.5 4h1.2l.8-1.5h5l.8 1.5h1.2A1.5 1.5 0 0 1 14 5.5v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-6Z" /><circle cx="8" cy="8.5" r="2.3" />
          </svg>
        </button>
        <button
          type="button"
          title={copied ? 'Copied to clipboard' : 'Copy graph PNG to clipboard'}
          onClick={() => void screenshot('copy')}
          className={`flex h-7 w-7 items-center justify-center rounded-lg border bg-slate-900 transition-colors hover:bg-slate-800 ${
            copied ? 'border-emerald-500 text-emerald-400' : 'border-slate-700 text-slate-100 hover:border-slate-500'
          }`}
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {copied ? (
              <path d="M3.5 8.5l3 3 6-7" />
            ) : (
              <>
                <rect x="3" y="3" width="10" height="11" rx="1.5" /><path d="M6 3V2.5A.5.5 0 0 1 6.5 2h3a.5.5 0 0 1 .5.5V3" /><path d="M6 8h4M6 10.5h4" />
              </>
            )}
          </svg>
        </button>
      </div>
    </div>
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none absolute bottom-3 left-12 z-20 rounded-lg border border-emerald-500/60 bg-slate-950/90 px-2 py-1 text-xs text-emerald-300 shadow-xl transition-opacity ${
        copied ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {copied ? 'Graph copied to clipboard' : ''}
    </div>
    </>
  );
}

function loadBlockDetails(blockTypeId: string): Promise<BlockDetails> {
  const virtualDetails = getVirtualRoutingBlockDetails(blockTypeId);
  return virtualDetails ? Promise.resolve(virtualDetails) : getBlockDetails(blockTypeId);
}

function toSchemaPorts(details: BlockDetails): SchemaPort[] {
  return [...details.inputPorts, ...details.outputPorts]
    .filter((port) => port.direction === 'input' || port.direction === 'output')
    .map((port) => ({
      name: port.name,
      direction: port.direction as 'input' | 'output',
      cardinalityKind: port.cardinalityKind,
      isExplicitDynamicCollection: port.isExplicitDynamicCollection,
      currentPortCount: port.currentPortCount,
      renderPortCount: port.renderPortCount,
      minPortCount: port.minPortCount,
      maxPortCount: port.maxPortCount,
      sizeParameter: port.sizeParameter,
      handleNameTemplate: port.handleNameTemplate,
      typeName: port.valueType,
      isOptional: port.isOptional,
      description: port.description,
    }));
}

function toFlowNodeData(
  node: EditorGraphNode,
  openRuntimeVisualizationId: string | null,
  onOpenRuntimeVisualization: (instanceId: string) => void,
  onCloseRuntimeVisualization: () => void,
  missingFromCatalog: boolean,
  fallbackRenderedPorts: { inputs: RenderedPort[]; outputs: RenderedPort[] },
  blockDetails?: BlockDetails,
  shortDisplayNameOverride?: string,
): FlowGraphNode {
  const parameterValues = Object.entries(node.parameters).reduce<Record<string, string>>(
    (acc, [name, entry]) => {
      acc[name] = entry.value;
      return acc;
    },
    {},
  );

  const resolvedPorts = blockDetails
    ? resolveRenderedPorts({
        schemaPorts: toSchemaPorts(blockDetails),
        parameterValues,
      })
    : fallbackRenderedPorts;
  const cardSummary = buildBlockCardSummary(node, blockDetails);
  const supportsRuntimeVisualization = isHttpTimeSeriesSink(node.blockTypeId);
  const executionMode = getNodeExecutionMode(node.executionMode);
  const rotation = node.rotation ?? 0;

  return {
    id: node.instanceId,
    type: 'gr4Node',
    position: node.position,
    selected: false,
    data: {
      instanceId: node.instanceId,
      blockTypeId: node.blockTypeId,
      displayName: toCanonicalBlockDisplayName(node.displayName, node.blockTypeId),
      shortDisplayName: shortDisplayNameOverride ?? cardSummary.shortDisplayName,
      missingFromCatalog,
      category: node.category,
      executionMode,
      rotation,
      parameterValues,
      parameterRows: cardSummary.parameterRows,
      parameterOverflowCount: cardSummary.parameterOverflowCount,
      renderedInputPorts: resolvedPorts.inputs,
      renderedOutputPorts: resolvedPorts.outputs,
      isVirtualRouting: isVirtualRoutingBlockType(node.blockTypeId),
      isNote: isNoteBlockType(node.blockTypeId),
      supportsRuntimeVisualization,
      isRuntimeVisualizationOpen: supportsRuntimeVisualization && openRuntimeVisualizationId === node.instanceId,
      onOpenRuntimeVisualization,
      onCloseRuntimeVisualization,
    },
  };
}

function toFlowEdge(edge: EditorGraphEdge): Edge {
  return {
    id: edge.id,
    source: edge.sourceInstanceId,
    target: edge.targetInstanceId,
    sourceHandle: edge.sourcePort,
    targetHandle: edge.targetPort,
    animated: false,
  };
}

type NodePortTypeMap = {
  inputTypes: Map<string, string | undefined>;
  outputTypes: Map<string, string | undefined>;
  inputHandleIdsByPortId: Map<string, string>;
  outputHandleIdsByPortId: Map<string, string>;
  inputPortIdsByHandleId: Map<string, string>;
  outputPortIdsByHandleId: Map<string, string>;
};

function toReactFlowHandleId(portId: string): string {
  const safeToken = Array.from(portId)
    .map((char) => (/^[A-Za-z0-9_-]$/.test(char) ? char : `_${char.codePointAt(0)?.toString(16)}_`))
    .join('');

  return `handle_${safeToken}`;
}

function buildNodePortTypeMap(nodes: Node<FlowNodeData>[]): Map<string, NodePortTypeMap> {
  return new Map(
    nodes.map((node) => [
      node.id,
      {
        inputTypes: new Map(
          node.data.renderedInputPorts
            .filter((port) => typeof port.portId === 'string')
            .map((port) => [port.portId as string, port.typeName]),
        ),
        inputHandleIdsByPortId: new Map(
          node.data.renderedInputPorts
            .filter((port) => typeof port.portId === 'string')
            .map((port) => [port.portId as string, port.handleId ?? port.portId ?? '']),
        ),
        inputPortIdsByHandleId: new Map(
          node.data.renderedInputPorts
            .filter((port) => typeof port.portId === 'string')
            .map((port) => [port.handleId ?? port.portId ?? '', port.portId as string]),
        ),
        outputTypes: new Map(
          node.data.renderedOutputPorts
            .filter((port) => typeof port.portId === 'string')
            .map((port) => [port.portId as string, port.typeName]),
        ),
        outputHandleIdsByPortId: new Map(
          node.data.renderedOutputPorts
            .filter((port) => typeof port.portId === 'string')
            .map((port) => [port.portId as string, port.handleId ?? port.portId ?? '']),
        ),
        outputPortIdsByHandleId: new Map(
          node.data.renderedOutputPorts
            .filter((port) => typeof port.portId === 'string')
            .map((port) => [port.handleId ?? port.portId ?? '', port.portId as string]),
        ),
      },
    ]),
  );
}

function toStyledFlowEdge(
  edge: EditorGraphEdge,
  nodePortTypeMap: Map<string, NodePortTypeMap>,
): Edge {
  const sourceNodePorts = nodePortTypeMap.get(edge.sourceInstanceId);
  const targetNodePorts = nodePortTypeMap.get(edge.targetInstanceId);
  const sourceType = edge.sourcePort ? sourceNodePorts?.outputTypes.get(edge.sourcePort) : undefined;
  const targetType = edge.targetPort ? targetNodePorts?.inputTypes.get(edge.targetPort) : undefined;
  const sourceHandle = edge.sourcePort ? sourceNodePorts?.outputHandleIdsByPortId.get(edge.sourcePort) : undefined;
  const targetHandle = edge.targetPort ? targetNodePorts?.inputHandleIdsByPortId.get(edge.targetPort) : undefined;
  const isMismatched = arePortTypesMismatched(sourceType, targetType);

  return {
    ...toFlowEdge({
      ...edge,
      sourcePort: sourceHandle ?? edge.sourcePort,
      targetPort: targetHandle ?? edge.targetPort,
    }),
    style: isMismatched
      ? {
          stroke: 'var(--theme-connection-invalid)',
          strokeWidth: 3,
        }
      : undefined,
    className: isMismatched ? 'theme-invalid' : undefined,
    animated: isMismatched,
  };
}

function buildFallbackRenderedPort(portId: string, direction: 'input' | 'output'): RenderedPort {
  return {
    key: `${direction}:${portId}:fallback`,
    direction,
    displayLabel: portId,
    portId,
    handleId: toReactFlowHandleId(portId),
    sourceSchemaName: portId,
    cardinalityKind: 'fixed',
    inference: 'inferred',
    connectable: true,
  };
}

function buildFallbackPortMap(edges: EditorGraphEdge[]): Map<string, { inputs: RenderedPort[]; outputs: RenderedPort[] }> {
  const inputIdsByNode = new Map<string, Set<string>>();
  const outputIdsByNode = new Map<string, Set<string>>();

  edges.forEach((edge) => {
    if (edge.targetPort) {
      if (!inputIdsByNode.has(edge.targetInstanceId)) {
        inputIdsByNode.set(edge.targetInstanceId, new Set());
      }
      inputIdsByNode.get(edge.targetInstanceId)?.add(edge.targetPort);
    }
    if (edge.sourcePort) {
      if (!outputIdsByNode.has(edge.sourceInstanceId)) {
        outputIdsByNode.set(edge.sourceInstanceId, new Set());
      }
      outputIdsByNode.get(edge.sourceInstanceId)?.add(edge.sourcePort);
    }
  });

  const nodeIds = new Set([...inputIdsByNode.keys(), ...outputIdsByNode.keys()]);
  return new Map(
    Array.from(nodeIds).map((nodeId) => [
      nodeId,
      {
        inputs: Array.from(inputIdsByNode.get(nodeId) ?? []).map((portId) => buildFallbackRenderedPort(portId, 'input')),
        outputs: Array.from(outputIdsByNode.get(nodeId) ?? []).map((portId) => buildFallbackRenderedPort(portId, 'output')),
      },
    ]),
  );
}

function buildStoreNodeSignature(nodes: EditorGraphNode[]): string {
  return JSON.stringify(
    nodes.map((node) => ({
      id: node.instanceId,
      position: node.position,
      displayName: node.displayName,
      blockTypeId: node.blockTypeId,
      category: node.category ?? null,
      executionMode: node.executionMode ?? 'active',
      rotation: node.rotation ?? 0,
      parameters: node.parameters,
    })),
  );
}

function buildRenderedNodeSignature(nodes: FlowGraphNode[]): string {
  return JSON.stringify(
    nodes.map((node) => ({
      id: node.id,
      displayName: node.data.displayName,
      shortDisplayName: node.data.shortDisplayName,
      missingFromCatalog: node.data.missingFromCatalog,
      inputPorts: node.data.renderedInputPorts.map((port) => ({
        key: port.key,
        portId: port.portId ?? null,
        handleId: port.handleId ?? null,
        typeName: port.typeName ?? null,
        connectable: port.connectable,
      })),
      outputPorts: node.data.renderedOutputPorts.map((port) => ({
        key: port.key,
        portId: port.portId ?? null,
        handleId: port.handleId ?? null,
        typeName: port.typeName ?? null,
        connectable: port.connectable,
      })),
      parameterRows: node.data.parameterRows,
      parameterOverflowCount: node.data.parameterOverflowCount,
      executionMode: node.data.executionMode,
      rotation: node.data.rotation,
      runtimeOpen: node.data.isRuntimeVisualizationOpen,
    })),
  );
}

/** The closest output port of another block within reach of the pointer. */
function findOutputHandleNear(root: HTMLElement, x: number, y: number, draggedNodeId?: string): HTMLElement | undefined {
  const handles = Array.from(root.querySelectorAll<HTMLElement>('.react-flow__handle.source')).filter(
    (handle) => handle.dataset.nodeid !== draggedNodeId,
  );
  return handles[nearestPort(x, y, handles.map((handle) => handle.getBoundingClientRect()))];
}

type DropHint = { left: number; top: number; width: number; height: number; label: string; accepted: boolean };

function PortDropHint({ hint }: { hint: DropHint }) {
  const tone = hint.accepted ? 'border-emerald-400 text-emerald-300' : 'border-amber-500 text-amber-300';
  return (
    <div className="pointer-events-none absolute z-30" style={{ left: hint.left, top: hint.top }}>
      <div className={`rounded-full border-2 ${tone}`} style={{ width: hint.width, height: hint.height }} />
      <div role="status" className={`absolute left-0 top-full mt-1 whitespace-nowrap rounded-md border bg-slate-950/95 px-2 py-0.5 text-xs shadow-xl ${tone}`}>
        {hint.label}
      </div>
    </div>
  );
}

function renderedInputs(details: BlockDetails): RenderedPort[] {
  return resolveRenderedPorts({ schemaPorts: toSchemaPorts(details), parameterValues: {} }).inputs;
}

const NEW_NODE_SIZE = { width: 224, height: 120 };

type GraphEditorPanelProps = {
  graphId: string;
  onOpenBlockProperties: (instanceId: string) => void;
  isBlockPropertiesOpen: boolean;
  commandsDisabled?: boolean;
};

export function GraphEditorPanel({
  graphId,
  onOpenBlockProperties,
  isBlockPropertiesOpen,
  commandsDisabled = false,
}: GraphEditorPanelProps) {
  const blockCatalogQuery = useBlockCatalogQuery();
  const editorNodes = useEditorStore((state) => state.nodes);
  const editorEdges = useEditorStore((state) => state.edges);
  const selectedNodeId = useEditorStore((state) => state.selectedNodeId);
  const applyFlowNodeChanges = useEditorStore((state) => state.applyFlowNodeChanges);
  const applyFlowEdgeChanges = useEditorStore((state) => state.applyFlowEdgeChanges);
  const selectNode = useEditorStore((state) => state.selectNode);
  const setNodePosition = useEditorStore((state) => state.setNodePosition);
  const setNodeExecutionMode = useEditorStore((state) => state.setNodeExecutionMode);
  const addNodeFromCatalogItem = useEditorStore((state) => state.addNodeFromCatalogItem);
  const reactFlow = useReactFlow();
  const canvasRef = useRef<HTMLDivElement>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number; y: number; nodeId?: string; flowPosition: { x: number; y: number };
  } | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const nodesInitialized = useNodesInitialized();
  const [revealNodeIds, setRevealNodeIds] = useState<string[] | null>(null);
  const addEdge = useEditorStore((state) => state.addEdge);
  const removeEdge = useEditorStore((state) => state.removeEdge);
  const copyNodesToClipboard = useEditorStore((state) => state.copyNodesToClipboard);
  const clipboard = useEditorStore((state) => state.clipboard);
  const pasteClipboard = useEditorStore((state) => state.pasteClipboard);
  const [openRuntimeVisualizationId, setOpenRuntimeVisualizationId] = useState<string | null>(null);

  const onOpenRuntimeVisualization = useCallback((instanceId: string) => {
    setOpenRuntimeVisualizationId(instanceId);
  }, []);

  const onCloseRuntimeVisualization = useCallback(() => {
    setOpenRuntimeVisualizationId(null);
  }, []);

  const uniqueBlockTypes = useMemo(
    () => Array.from(new Set(editorNodes.map((node) => node.blockTypeId))),
    [editorNodes],
  );
  const queryClient = useQueryClient();
  const blockDetailQueries = useQueries({
    queries: uniqueBlockTypes.map((blockTypeId) => ({
      queryKey: ['block-details', blockTypeId],
      queryFn: () => loadBlockDetails(blockTypeId),
      staleTime: 60_000,
    })),
  });
  const blockDetailsByType = useMemo(() => {
    const map = new Map<string, BlockDetails>();
    uniqueBlockTypes.forEach((blockTypeId, index) => {
      const query = blockDetailQueries[index];
      if (query?.data) {
        map.set(blockTypeId, query.data);
      }
    });
    return map;
  }, [blockDetailQueries, uniqueBlockTypes]);
  const catalogBlockTypeIds = useMemo(() => {
    return new Set([
      ...getVirtualRoutingCatalogBlocks().map((block) => block.blockTypeId),
      ...(blockCatalogQuery.data ?? []).map((block) => block.blockTypeId),
    ]);
  }, [blockCatalogQuery.data]);
  const hasResolvedCatalog = blockCatalogQuery.isSuccess;
  const fallbackPortsByNodeId = useMemo(() => buildFallbackPortMap(editorEdges), [editorEdges]);

  const nodes = useMemo(
    () => {
      return editorNodes.map((block) => {
        return toFlowNodeData(
          block,
          openRuntimeVisualizationId,
          onOpenRuntimeVisualization,
          onCloseRuntimeVisualization,
          hasResolvedCatalog && !catalogBlockTypeIds.has(block.blockTypeId),
          fallbackPortsByNodeId.get(block.instanceId) ?? { inputs: [], outputs: [] },
          blockDetailsByType.get(block.blockTypeId),
          toShortBlockName(block.displayName, block.blockTypeId),
        );
      });
    },
    [
      blockDetailsByType,
      catalogBlockTypeIds,
      editorNodes,
      fallbackPortsByNodeId,
      hasResolvedCatalog,
      onCloseRuntimeVisualization,
      onOpenRuntimeVisualization,
      openRuntimeVisualizationId,
    ],
  );
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const nodePortTypeMap = useMemo(() => buildNodePortTypeMap(nodes), [nodes]);
  const flowEdges = useMemo(
    () => editorEdges.map((edge) => ({ ...toStyledFlowEdge(edge, nodePortTypeMap), selected: selectedEdgeIds.includes(edge.id) })),
    [editorEdges, nodePortTypeMap, selectedEdgeIds],
  );
  const storeNodeSignature = useMemo(() => buildStoreNodeSignature(editorNodes), [editorNodes]);
  const renderedNodeSignature = useMemo(() => buildRenderedNodeSignature(nodes), [nodes]);
  const [flowNodes, setFlowNodes] = useState<FlowGraphNode[]>(nodes);
  const latestSemanticNodesRef = useRef(nodes);
  const latestSelectedNodeIdRef = useRef(selectedNodeId);
  const latestFlowNodesRef = useRef(flowNodes);
  const pendingPasteSelectionRef = useRef<string[] | null>(null);
  const selectedFlowNodeIds = useMemo(
    () => flowNodes.filter((node) => node.selected).map((node) => node.id),
    [flowNodes],
  );

  useEffect(() => {
    // Keep the most recent semantic node payload available without forcing a local-flow reset every render.
    latestSemanticNodesRef.current = nodes;
    latestSelectedNodeIdRef.current = selectedNodeId;
  }, [nodes, selectedNodeId]);

  useEffect(() => {
    // Merge persisted graph changes and async-rendered node metadata into the local React Flow nodes.
    setFlowNodes((current) => mergeFlowNodes(current, latestSemanticNodesRef.current, latestSelectedNodeIdRef.current));
  }, [renderedNodeSignature, storeNodeSignature]);

  useEffect(() => {
    latestFlowNodesRef.current = flowNodes;
  }, [flowNodes]);

  useEffect(() => {
    const pendingSelection = pendingPasteSelectionRef.current;
    if (!pendingSelection) {
      return;
    }

    const selectedIds = new Set(pendingSelection);
    setFlowNodes((current) => current.map((node) => ({ ...node, selected: selectedIds.has(node.id) })));
    pendingPasteSelectionRef.current = null;
  }, [editorNodes, editorEdges]);

  useEffect(() => {
    if (!nodesInitialized || !revealNodeIds ||
      !revealNodeIds.every((id) => {
        const node = reactFlow.getNode(id);
        return node?.measured?.width && node.measured.height;
      })) return;
    void reactFlow.fitView({ nodes: revealNodeIds.map((id) => ({ id })), padding: 0.3, minZoom: 0.01, maxZoom: 1 });
    setRevealNodeIds(null);
  }, [nodesInitialized, revealNodeIds, flowNodes, reactFlow]);

  const onNodesChange = useCallback(
    (changes: NodeChange<FlowGraphNode>[]) => {
      setFlowNodes((current) => applyNodeChanges(changes, current));

      const persistedChanges = changes.filter((change) => change.type === 'remove');
      if (persistedChanges.length > 0) {
        applyFlowNodeChanges(persistedChanges as NodeChange[]);
      }
    },
    [applyFlowNodeChanges],
  );

  const onSelectionChange = useCallback(
    ({ nodes: selectedNodes }: { nodes: FlowGraphNode[] }) => {
      selectNode(selectedNodes[selectedNodes.length - 1]?.id ?? null);
    },
    [selectNode],
  );

  const getTargetNodeIds = useCallback(() => {
    return selectedFlowNodeIds.length > 0 ? selectedFlowNodeIds : selectedNodeId ? [selectedNodeId] : [];
  }, [selectedFlowNodeIds, selectedNodeId]);

  const rotateNodes = useEditorStore((state) => state.rotateNodes);

  const isBypassableNodeId = useCallback(
    (nodeId: string) => {
      const flowNode = latestFlowNodesRef.current.find((entry) => entry.id === nodeId);
      if (flowNode) {
        return flowNode.data.renderedInputPorts.length === 1 && flowNode.data.renderedOutputPorts.length === 1;
      }

      const node = editorNodes.find((entry) => entry.instanceId === nodeId);
      return isLinearBypassableBlock(blockDetailsByType.get(node?.blockTypeId ?? ''));
    },
    [blockDetailsByType, editorNodes],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) {
        return;
      }

      const sourceNodePorts = nodePortTypeMap.get(connection.source);
      const targetNodePorts = nodePortTypeMap.get(connection.target);
      const sourcePort =
        (connection.sourceHandle && sourceNodePorts?.outputPortIdsByHandleId.get(connection.sourceHandle)) ||
        connection.sourceHandle ||
        undefined;
      const targetPort =
        (connection.targetHandle && targetNodePorts?.inputPortIdsByHandleId.get(connection.targetHandle)) ||
        connection.targetHandle ||
        undefined;

      addEdge({
        sourceInstanceId: connection.source,
        targetInstanceId: connection.target,
        sourcePort,
        targetPort,
      });
    },
    [addEdge, nodePortTypeMap],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      setSelectedEdgeIds((current) => {
        const next = new Set(current);
        for (const change of changes) {
          if (change.type === 'select') {
            if (change.selected) next.add(change.id);
            else next.delete(change.id);
          } else if (change.type === 'remove') next.delete(change.id);
        }
        return next.size === current.length && current.every((id) => next.has(id)) ? current : [...next];
      });
      applyFlowEdgeChanges(changes);
    },
    [applyFlowEdgeChanges],
  );

  const resolvePortDrop = useCallback(
    (x: number, y: number, size: { width: number; height: number }, draggedNodeId?: string) => {
      const root = canvasRef.current;
      const handle = root ? findOutputHandleNear(root, x, y, draggedNodeId) : undefined;
      const sourceInstanceId = handle?.dataset.nodeid;
      const ports = sourceInstanceId ? nodePortTypeMap.get(sourceInstanceId) : undefined;
      const sourcePort = ports?.outputPortIdsByHandleId.get(handle?.dataset.handleid ?? '');
      if (!handle || !sourceInstanceId || !sourcePort) return null;

      const rect = handle.getBoundingClientRect();
      const topLeft = reactFlow.screenToFlowPosition({ x: rect.left, y: rect.top }, { snapToGrid: false });
      const bottomRight = reactFlow.screenToFlowPosition({ x: rect.right, y: rect.bottom }, { snapToGrid: false });
      const side = handle.dataset.handlepos as PortSide;
      const beside = positionBesidePort(
        { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y },
        side,
        size,
      );
      const otherBlocks = reactFlow
        .getNodes()
        .filter((node) => node.id !== draggedNodeId)
        .map((node) => ({ ...node.position, ...NEW_NODE_SIZE, ...node.measured }));
      return {
        rect,
        sourceInstanceId,
        sourcePort,
        sourceType: ports?.outputTypes.get(sourcePort),
        position: clearOfBlocks(beside, side, size, otherBlocks),
      };
    },
    [nodePortTypeMap, reactFlow],
  );

  const [dropHint, setDropHint] = useState<DropHint | null>(null);

  /** Rings the port and says which input a drop would connect, or why it would not. */
  const showDropHint = useCallback(
    (drop: ReturnType<typeof resolvePortDrop>, instanceId: string, inputs: RenderedPort[] | undefined) => {
      const bounds = canvasRef.current?.getBoundingClientRect();
      if (!drop || !bounds) {
        setDropHint(null);
        return;
      }
      const targetPort = inputs && findInputForOutput(drop.sourceType, instanceId, inputs, editorEdges);
      setDropHint({
        left: drop.rect.left - bounds.left,
        top: drop.rect.top - bounds.top,
        width: drop.rect.width,
        height: drop.rect.height,
        accepted: !inputs || Boolean(targetPort),
        label: !inputs ? 'Connect' : targetPort ? `Connect to ${targetPort}` : `No free ${drop.sourceType ?? 'compatible'} input`,
      });
    },
    [editorEdges],
  );

  const onNodeDrag = useCallback<OnNodeDrag<FlowGraphNode>>(
    (event, node, draggedNodes) => {
      if (commandsDisabled || isBlockPropertiesOpen || draggedNodes.length !== 1 || !('clientX' in event)) return;
      const drop = resolvePortDrop(event.clientX, event.clientY, NEW_NODE_SIZE, node.id);
      showDropHint(drop, node.id, node.data.renderedInputPorts);
    },
    [commandsDisabled, isBlockPropertiesOpen, resolvePortDrop, showDropHint],
  );

  const onNodeDragStop = useCallback<OnNodeDrag<FlowGraphNode>>(
    (event, node, draggedNodes) => {
      setDropHint(null);
      if (!commandsDisabled && !isBlockPropertiesOpen && draggedNodes.length === 1 && 'clientX' in event) {
        const size = { ...NEW_NODE_SIZE, ...node.measured };
        const drop = resolvePortDrop(event.clientX, event.clientY, size, node.id);
        const targetPort = drop && findInputForOutput(drop.sourceType, node.id, node.data.renderedInputPorts, editorEdges);
        if (drop && targetPort) {
          addEdge({ sourceInstanceId: drop.sourceInstanceId, sourcePort: drop.sourcePort, targetInstanceId: node.id, targetPort });
          setFlowNodes((current) => current.map((entry) => (entry.id === node.id ? { ...entry, position: drop.position } : entry)));
          setNodePosition(node.id, drop.position);
          return;
        }
      }

      const idsToPersist = selectedFlowNodeIds.length > 0 ? selectedFlowNodeIds : [node.id];
      const currentNodesById = new Map(latestFlowNodesRef.current.map((entry) => [entry.id, entry]));

      idsToPersist.forEach((id) => {
        const current = currentNodesById.get(id);
        if (current) {
          setNodePosition(id, current.position);
        }
      });
    },
    [addEdge, commandsDisabled, editorEdges, isBlockPropertiesOpen, resolvePortDrop, selectedFlowNodeIds, setNodePosition],
  );

  const onDragOver = useCallback((event: React.DragEvent) => {
    if (!event.dataTransfer.types.includes(CATALOG_BLOCK_DRAG_MIME)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';

    const { blockTypeId } = catalogDrag;
    const drop = resolvePortDrop(event.clientX, event.clientY, NEW_NODE_SIZE);
    let inputs: RenderedPort[] | undefined;
    if (drop && blockTypeId) {
      const queryKey = ['block-details', blockTypeId];
      const details = queryClient.getQueryData<BlockDetails>(queryKey);
      if (details) inputs = renderedInputs(details);
      else void queryClient.prefetchQuery({ queryKey, queryFn: () => loadBlockDetails(blockTypeId), staleTime: 60_000 });
    }
    showDropHint(drop, '', inputs);
  }, [queryClient, resolvePortDrop, showDropHint]);

  const onDragLeave = useCallback((event: React.DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) setDropHint(null);
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      const raw = event.dataTransfer.getData(CATALOG_BLOCK_DRAG_MIME);
      if (!raw) {
        return;
      }
      event.preventDefault();
      let block: EditorCatalogBlock;
      try {
        block = JSON.parse(raw) as EditorCatalogBlock;
      } catch {
        return;
      }
      if (typeof block.blockTypeId !== 'string') {
        return;
      }
      setDropHint(null);
      let drop = resolvePortDrop(event.clientX, event.clientY, NEW_NODE_SIZE);
      // A block known not to fit is dropped where the pointer is.
      const known = queryClient.getQueryData<BlockDetails>(['block-details', block.blockTypeId]);
      if (drop && known && !findInputForOutput(drop.sourceType, '', renderedInputs(known), [])) drop = null;
      const position = drop?.position ?? reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      addNodeFromCatalogItem(block, position);
      if (!drop) return;
      const source = drop;

      // The new block's ports are only known once its details have loaded.
      const { nodes: nodesAfterAdd } = useEditorStore.getState();
      const added = nodesAfterAdd[nodesAfterAdd.length - 1];
      if (!added) return;
      void queryClient
        .fetchQuery({
          queryKey: ['block-details', added.blockTypeId],
          queryFn: () => loadBlockDetails(added.blockTypeId),
          staleTime: 60_000,
        })
        .then((details) => {
          const { nodes: currentNodes, edges } = useEditorStore.getState();
          // Either block may be gone by now (deleted, or another graph tab opened).
          if (!currentNodes.some((node) => node[editorNodeIdentity] === added[editorNodeIdentity])) return;
          if (!currentNodes.some((node) => node.instanceId === source.sourceInstanceId)) return;
          const targetPort = findInputForOutput(source.sourceType, added.instanceId, renderedInputs(details), edges);
          if (targetPort) {
            addEdge({ sourceInstanceId: source.sourceInstanceId, sourcePort: source.sourcePort, targetInstanceId: added.instanceId, targetPort });
          }
        })
        .catch((error) => console.warn('Could not connect the dropped block:', error));
    },
    [addEdge, addNodeFromCatalogItem, queryClient, reactFlow, resolvePortDrop],
  );

  useEffect(() => {
    if (!openRuntimeVisualizationId) {
      return;
    }

    const stillExists = editorNodes.some((node) => node.instanceId === openRuntimeVisualizationId);
    if (!stillExists) {
      setOpenRuntimeVisualizationId(null);
    }
  }, [editorNodes, openRuntimeVisualizationId]);

  const deleteSelectedNodes = () => {
    const ids = getTargetNodeIds();
    setFlowNodes((current) => current.filter((node) => !ids.includes(node.id)));
    applyFlowNodeChanges(ids.map((id) => ({ id, type: 'remove' } as NodeChange)));
    applyFlowEdgeChanges(selectedEdgeIds.map((id) => ({ id, type: 'remove' })));
    setSelectedEdgeIds([]);
  };
  const canEdit = !commandsDisabled && !isBlockPropertiesOpen;
  const hasSelection = getTargetNodeIds().length > 0;
  const targetNodeIds = getTargetNodeIds();
  const propertiesNodeId = contextMenu?.nodeId ?? selectedNodeId;
  const graphCommands: StudioCommands = {
    ...createSelectionCommands({
      nodes: editorNodes, nodeIds: targetNodeIds, canEdit,
      isBypassable: isBypassableNodeId, setExecutionMode: setNodeExecutionMode,
      rotateNodes: (ids, direction) => {
        const sizes = new Map<string, { width: number; height: number }>();
        ids.forEach((id) => {
          const measured = reactFlow.getNode(id)?.measured;
          if (measured?.width && measured.height) sizes.set(id, { width: measured.width, height: measured.height });
        });
        rotateNodes(ids, direction, sizes);
      },
    }),
    properties: { enabled: canEdit && Boolean(propertiesNodeId), execute: () => {
      if (propertiesNodeId) onOpenBlockProperties(propertiesNodeId);
    } },
    cut: { enabled: canEdit && selectedFlowNodeIds.length > 0, execute: () => { copyNodesToClipboard(selectedFlowNodeIds, graphId); deleteSelectedNodes(); } },
    copy: { enabled: canEdit && selectedFlowNodeIds.length > 0, execute: () => copyNodesToClipboard(selectedFlowNodeIds, graphId) },
    paste: { enabled: canEdit && Boolean(clipboard), execute: () => {
      const bounds = canvasRef.current?.getBoundingClientRect();
      const targetPosition = contextMenu?.flowPosition ?? (clipboard?.sourceGraphId !== graphId && bounds
        ? reactFlow.screenToFlowPosition({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 })
        : undefined);
      const pasted = pasteClipboard(targetPosition);
      if (pasted) {
        pendingPasteSelectionRef.current = pasted.nodeIds;
        setSelectedEdgeIds([]);
        setRevealNodeIds(pasted.nodeIds);
      }
    } },
    delete: { enabled: canEdit && (hasSelection || selectedEdgeIds.length > 0), execute: deleteSelectedNodes },
    selectAll: { enabled: canEdit && editorNodes.length > 0, execute: () => {
      setFlowNodes((current) => current.map((node) => ({ ...node, selected: true })));
      selectNode(editorNodes[0]?.instanceId ?? null);
      setSelectedEdgeIds(editorEdges.map((edge) => edge.id));
    } },
    zoomIn: { enabled: canEdit, execute: () => reactFlow.zoomIn({ duration: 160 }) },
    zoomOut: { enabled: canEdit, execute: () => reactFlow.zoomOut({ duration: 160 }) },
    fitView: { enabled: canEdit, execute: () => reactFlow.fitView({ duration: 180, padding: 0.2 }) },
  };
  useStudioCommands(graphCommands);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isBlockPropertiesOpen || commandsDisabled) {
        return;
      }

      if (isTextEditingTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey) {
        const key = event.key.toLowerCase();
        const command = key === 'c' ? 'copy' : key === 'v' ? 'paste' : key === 'x' ? 'cut' : key === 'a' ? 'selectAll' : null;
        if (command) {
          event.preventDefault();
          executeStudioCommand(command);
          return;
        }
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        executeStudioCommand('delete');
        return;
      }

      const key = event.key.toLowerCase();
      const command = key === 'arrowleft' ? 'rotateLeft' : key === 'arrowright' ? 'rotateRight'
        : key === 'e' ? 'enable' : key === 'd' ? 'disable' : key === 'b' ? 'bypass'
        : key === 'enter' ? 'properties' : null;
      if (command) {
        event.preventDefault();
        executeStudioCommand(command);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isBlockPropertiesOpen, commandsDisabled]);

  return (
    <div ref={canvasRef} className="relative h-full w-full">
      <div className="absolute left-3 top-3 z-10 rounded-md border border-slate-700 bg-slate-900/90 px-2 py-1 text-xs text-slate-300">
        Blocks: {editorNodes.length} | Edges: {editorEdges.length}
      </div>

      {editorNodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <div className="rounded-md border border-dashed border-slate-700 bg-slate-900/80 px-4 py-3 text-sm text-slate-400">
            Add a block from the catalog to start building a graph.
          </div>
        </div>
      )}

      <ReactFlow
        deleteKeyCode={null}
        selectionOnDrag
        selectionKeyCode={null}
        panOnDrag={[1]}
        panActivationKeyCode={null}
        panOnScroll={false}
        zoomOnScroll={false}
        zoomActivationKeyCode="Control"
        zoomOnDoubleClick={false}
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodeContextMenu={(event, node) => {
          event.preventDefault();
          if (!canEdit) return;
          const ids = contextSelection(selectedFlowNodeIds, node.id);
          setFlowNodes((current) => current.map((entry) => ({ ...entry, selected: ids.includes(entry.id) })));
          if (!selectedFlowNodeIds.includes(node.id)) setSelectedEdgeIds([]);
          selectNode(node.id);
          setContextMenu({ x: event.clientX, y: event.clientY, nodeId: node.id,
            flowPosition: reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY }) });
        }}
        onSelectionContextMenu={(event, selection) => {
          event.preventDefault();
          if (!canEdit || selection.length === 0) return;
          const nodeId = selection.some((node) => node.id === selectedNodeId) ? selectedNodeId! : selection[0].id;
          setContextMenu({ x: event.clientX, y: event.clientY, nodeId,
            flowPosition: reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY }) });
        }}
        onPaneContextMenu={(event) => {
          event.preventDefault();
          if (!canEdit) return;
          setContextMenu({ x: event.clientX, y: event.clientY,
            flowPosition: reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY }) });
        }}
        onMoveStart={closeContextMenu}
        onPaneClick={() => {
          closeContextMenu();
          setFlowNodes((current) =>
            current.map((node) =>
              node.selected
                ? {
                    ...node,
                    selected: false,
                  }
                : node,
            ),
          );
          selectNode(null);
        }}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onNodeDoubleClick={(_, node) => {
          selectNode(node.id);
          onOpenBlockProperties(node.id);
        }}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onEdgeDoubleClick={(_, edge) => removeEdge(edge.id)}
        onSelectionChange={onSelectionChange}
        selectionMode={SelectionMode.Partial}
      >
        <Background gap={16} size={1} color="var(--theme-canvas-grid)" />
        <GraphCanvasControls getRoot={() => canvasRef.current} />
      </ReactFlow>
      {dropHint && <PortDropHint hint={dropHint} />}
      {contextMenu && canEdit && <GraphContextMenu
        x={contextMenu.x} y={contextMenu.y} block={Boolean(contextMenu.nodeId)} commands={graphCommands}
        bypassReason={targetNodeIds.every(isBypassableNodeId) ? undefined : 'Every selected block must have exactly one input and one output to bypass.'}
        onClose={closeContextMenu}
        onSelect={(command) => { executeStudioCommand(command); closeContextMenu(); }}
      />}
    </div>
  );
}
