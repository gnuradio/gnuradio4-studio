import { place, withPlacements } from '../../graph-document/model/placement';
import { remapTargets } from '../../application/runtime/named-bindings';
import { create } from 'zustand';
import { rotateGraphNodes } from '../model/node-rotation';
import type { EdgeChange, NodeChange } from '@xyflow/react';
import type { ExpressionBinding } from '../../variables/model/types';
import type { EditorSnapshot } from '../../graph-tabs/store/graphTabsStore';
import { createNextVariableName, createUniqueVariableName } from '../../variables/model/variable-binding';
import type { BlockDetails } from '../../../lib/api/block-details';
import { defaultVisualization } from '../../workspace/model/visualization-registry';
import { normalizeStudioLayoutSpec } from '../../graph-document/model/studio-layout';
import { toShortBlockName } from '../model/presentation';
import { allocateWorkspaceId, type ApplicationSpec, type StudioLayoutSpec, type StudioPanelSpec, type StudioPlotPaletteSpec, type StudioVariable } from '../../graph-document/model/studio-workspace';
import {
  buildInitialParameterDrafts,
  createEditorNode,
  createEdgeId,
  getNextNodePosition,
} from '../model/nodeFactory';
import {
  buildGraphClipboardPayload,
  pasteGraphClipboardPayload,
  type GraphClipboardPayload,
} from '../model/clipboard';
import { editorNodeIdentity } from '../model/types';
import type {
  EditorCatalogBlock,
  EditorGraphEdge,
  EditorGraphNode,
  EditorNodeParameterDrafts,
  GraphPoint,
} from '../model/types';

type AddEdgeInput = {
  sourceInstanceId: string;
  targetInstanceId: string;
  sourcePort?: string;
  targetPort?: string;
};

function advanceNodeSequence(sequence: number): number {
  const next = sequence + 1;
  return Number.isSafeInteger(next) ? next : 1;
}

function nodeSequenceAfterInstanceId(instanceId: string): number {
  return advanceNodeSequence(Number(instanceId.match(/_(\d+)$/)?.[1] ?? 0));
}

function ensureEditorNodeIdentity(node: EditorGraphNode): EditorGraphNode {
  return node[editorNodeIdentity] ? node : { ...node, [editorNodeIdentity]: Symbol() };
}

// Create default views when inserting nodes. Saved panels are independent of the node list.
function panelsAfterInsertion(state: EditorState, added: EditorGraphNode[]) {
  const panels = [...state.studioPanels];
  for (const node of added) {
    const view = defaultVisualization(node.blockTypeId, node.parameters.persistence?.value);
    if (!view || !node.stream) continue;
    panels.push({
      id: allocateWorkspaceId('panel', panels), nodeId: node.instanceId,
      kind: view.kind, visualizationId: view.visualizationId,
      title: toShortBlockName(node.displayName, node.blockTypeId),
      visible: false, previewOnCanvas: false,
    });
  }
  return updatePanelLayout(state, panels, false);
}

// Retain unresolved targets across deletion and reopen. Automatic insertion,
// paste and rename must not capture an ID still referenced by an instrument.
function reservedNodeIds(state: EditorState) {
  const ids = new Set(state.nodes.map(node => node.instanceId));
  for (const panel of state.studioPanels) {
    if (panel.nodeId) ids.add(panel.nodeId);
    if (panel.kind === 'control') {
      for (const { binding } of panel.widgets) if (binding.kind === 'parameter') ids.add(binding.nodeId);
    } else {
      for (const target of Object.values(panel.bindings ?? {})) if (target.kind !== 'variable') ids.add(target.nodeId);
    }
  }
  return ids;
}

function reservedVariableNames(state: EditorState) {
  return state.studioPanels.flatMap(panel => panel.kind === 'control'
    ? panel.widgets.flatMap(({ binding }) => binding.kind === 'variable' ? [binding.variableName] : []) : []);
}

function updatePanelLayout(state: EditorState, studioPanels: StudioPanelSpec[], placeNew = true) {
  const previous = new Set(state.studioPanels.map(panel => panel.id));
  const added = studioPanels.filter(panel => !previous.has(panel.id));
  if (!added.length && studioPanels.length === previous.size) return { studioPanels };
  // A new instrument in a named workspace must not also appear in the
  // implicit Default, which still uses panel.visible for its own visibility.
  if (state.workspaces?.active && !state.workspaces.version && added.length) {
    studioPanels = studioPanels.map(panel => previous.has(panel.id) ? panel : { ...panel, visible: false });
  }
  const studioLayout = state.studioLayout
    ? normalizeStudioLayoutSpec(state.studioLayout, studioPanels.map(panel => panel.id))
    : state.studioLayout;
  const ids = new Set(studioPanels.map(panel => panel.id));
  const workspaces = state.workspaces && {
    ...state.workspaces,
    boards: state.workspaces.boards.map(board => {
      const kept = board.placements.filter(p => ids.has(p.panelId));
      let next = kept.length === board.placements.length ? board : withPlacements(board, kept);
      if (placeNew && board.id === state.workspaces?.active) {
        for (const panel of added) next = place(next, panel.id);
      }
      return next;
    }),
  };
  return { studioPanels, studioLayout, workspaces };
}

type EditorState = {
  nodes: EditorGraphNode[];
  edges: EditorGraphEdge[];
  documentName: string;
  documentDescription?: string;
  schedulerId?: string;
  studioPanels: StudioPanelSpec[];
  studioVariables: StudioVariable[];
  workspaces?: import('../../graph-document/model/studio-workspace').InstrumentWorkspaces;
  studioLayout?: StudioLayoutSpec;
  studioPlotPalettes?: StudioPlotPaletteSpec[];
  application?: ApplicationSpec;
  clipboard: GraphClipboardPayload | null;
  clipboardPasteSequence: number;
  selectedNodeId: string | null;
  nextNodeSequence: number;
  getNodeById: (instanceId: string) => EditorGraphNode | undefined;
  getGraphSnapshot: () => EditorSnapshot;
  setStudioPanels: (panels: StudioPanelSpec[]) => void;
  setDocumentSchedulerId: (schedulerId?: string) => void;
  setDocumentDescription: (description: string) => void;
  setStudioVariables: (variables: StudioVariable[]) => void;
  setStudioPlotPalettes: (palettes: StudioPlotPaletteSpec[]) => void;
  setStudioLayout: (layout: StudioLayoutSpec) => void;
  setApplication: (application: ApplicationSpec | undefined) => void;
  clearGraph: () => void;
  replaceGraph: (input: EditorSnapshot) => void;
  addNodeFromCatalogItem: (block: EditorCatalogBlock, position?: GraphPoint) => void;
  applyFlowNodeChanges: (changes: NodeChange[]) => void;
  applyFlowEdgeChanges: (changes: EdgeChange[]) => void;
  selectNode: (nodeId: string | null) => void;
  renameNodeInstanceId: (nodeId: string, instanceId: string) => { ok: true; instanceId: string } | { ok: false; error: string };
  setNodePosition: (nodeId: string, position: GraphPoint) => void;
  setNodeExecutionMode: (nodeId: string, executionMode: 'active' | 'disabled' | 'bypassed') => void;
  rotateNodes: (nodeIds: readonly string[], direction: 'left' | 'right', sizes?: ReadonlyMap<string, { width: number; height: number }>) => void;
  setNodeRotation: (nodeId: string, rotation: 0 | 90 | 180 | 270) => void;
  removeNode: (nodeId: string) => void;
  addEdge: (input: AddEdgeInput) => void;
  removeEdge: (edgeId: string) => void;
  updateNodeParameter: (instanceId: string, parameterName: string, value: string) => void;
  updateNodeParameters: (instanceId: string, parameterValues: Record<string, string>) => void;
  updateNodeParameterBinding: (instanceId: string, parameterName: string, binding: ExpressionBinding) => void;
  updateNodeParameterBindings: (instanceId: string, parameterValues: Record<string, ExpressionBinding | undefined>) => void;
  ensureNodeParametersInitialized: (instanceId: string, blockDetails: BlockDetails) => void;
  addVariable: (input?: { name?: string; binding?: ExpressionBinding }) => string;
  updateVariable: (variableId: string, patch: Partial<Pick<StudioVariable, 'name' | 'binding' | 'argument'>>) => void;
  removeVariable: (variableId: string) => void;
  copyNodesToClipboard: (nodeIds: readonly string[], sourceGraphId?: string) => void;
  pasteClipboard: (targetPosition?: GraphPoint) => { nodeIds: string[] } | null;
};

export const useEditorStore = create<EditorState>((set, get) => ({
  nodes: [],
  edges: [],
  documentName: 'Untitled Graph',
  documentDescription: undefined,
  schedulerId: undefined,
  studioPanels: [],
  studioVariables: [],
  studioLayout: undefined,
  studioPlotPalettes: undefined,
  application: undefined,
  clipboard: null,
  clipboardPasteSequence: 0,
  selectedNodeId: null,
  nextNodeSequence: 1,
  getNodeById: (instanceId) => {
    return get().nodes.find((node) => node.instanceId === instanceId);
  },
  getGraphSnapshot: () => {
    const state = get();
    return {
      nodes: state.nodes,
      edges: state.edges,
      metadata: {
        name: state.documentName,
        description: state.documentDescription,
        schedulerId: state.schedulerId,
        studioPanels: state.studioPanels,
        studioVariables: state.studioVariables,
        workspaces: state.workspaces,
        studioLayout: state.studioLayout,
        studioPlotPalettes: state.studioPlotPalettes,
        application: state.application,
      },
    };
  },
  setStudioPanels: (panels) => {
    set(state => updatePanelLayout(state, panels));
  },
  setDocumentSchedulerId: (schedulerId) => {
    set({
      schedulerId,
    });
  },
  setDocumentDescription: (description) => set({ documentDescription: description }),
  setStudioVariables: (variables) => {
    set({
      studioVariables: variables,
    });
  },
  setStudioPlotPalettes: (palettes) => {
    set({
      studioPlotPalettes: palettes,
    });
  },
  setStudioLayout: (layout) => {
    set({
      studioLayout: layout,
    });
  },
  setApplication: (application) => {
    set({
      application,
    });
  },
  clearGraph: () => {
    set({
      nodes: [],
      edges: [],
      studioPanels: [],
      studioVariables: [],
      workspaces: undefined,
      studioLayout: undefined,
      studioPlotPalettes: undefined,
      application: undefined,
      schedulerId: undefined,
      selectedNodeId: null,
      nextNodeSequence: 1,
    });
  },
  replaceGraph: ({ nodes, edges, metadata }) => {
    const nextNodeSequence = nodes.reduce(
      (next, node) => Math.max(next, nodeSequenceAfterInstanceId(node.instanceId)),
      nodes.length + 1,
    );

    set((state) => ({
      nodes: nodes.map(ensureEditorNodeIdentity),
      edges,
      documentName: metadata.name,
      documentDescription: metadata.description,
      schedulerId: metadata.schedulerId,
      studioPanels: metadata.studioPanels,
      studioVariables: metadata.studioVariables,
      workspaces: metadata.workspaces,
      studioLayout: metadata.studioLayout,
      studioPlotPalettes: metadata.studioPlotPalettes,
      application: metadata.application,
      clipboard: state.clipboard,
      clipboardPasteSequence: 0,
      selectedNodeId: null,
      nextNodeSequence,
    }));
  },
  addNodeFromCatalogItem: (block, dropPosition) => {
    set((state) => {
      const position = dropPosition ?? getNextNodePosition(state.nodes.length);
      const existingIds = reservedNodeIds(state);
      let sequence = state.nextNodeSequence;
      let node = createEditorNode(block, sequence, position);
      while (existingIds.has(node.instanceId)) {
        sequence = advanceNodeSequence(sequence);
        node = createEditorNode(block, sequence, position);
      }

      return {
        nodes: [...state.nodes, ensureEditorNodeIdentity(node)],
        ...panelsAfterInsertion(state, [node]),
        selectedNodeId: node.instanceId,
        nextNodeSequence: advanceNodeSequence(sequence),
      };
    });
  },
  applyFlowNodeChanges: (changes) => {
    if (changes.length === 0) {
      return;
    }

    set((state) => {
      const removedNodeIds = new Set<string>();
      const positionByNodeId = new Map<string, GraphPoint>();
      let nextSelectedNodeId = state.selectedNodeId;
      let selectionTouched = false;

      changes.forEach((change) => {
        if (change.type === 'remove') {
          removedNodeIds.add(change.id);
          if (nextSelectedNodeId === change.id) {
            nextSelectedNodeId = null;
            selectionTouched = true;
          }
          return;
        }

        if (change.type === 'position') {
          const nextPosition =
            change.position ??
            ((change as NodeChange & { positionAbsolute?: GraphPoint }).positionAbsolute ?? null);
          if (nextPosition) {
            positionByNodeId.set(change.id, nextPosition);
          }
          return;
        }

        if (change.type === 'select') {
          selectionTouched = true;
          if (change.selected) {
            nextSelectedNodeId = change.id;
          } else if (nextSelectedNodeId === change.id) {
            nextSelectedNodeId = null;
          }
        }
      });

      let nodesChanged = false;
      const nextNodes = state.nodes
        .filter((node) => {
          const keep = !removedNodeIds.has(node.instanceId);
          if (!keep) {
            nodesChanged = true;
          }
          return keep;
        })
        .map((node) => {
          const nextPosition = positionByNodeId.get(node.instanceId);
          if (!nextPosition) {
            return node;
          }
          if (node.position.x === nextPosition.x && node.position.y === nextPosition.y) {
            return node;
          }
          nodesChanged = true;
          return {
            ...node,
            position: {
              x: nextPosition.x,
              y: nextPosition.y,
            },
          };
        });

      let edgesChanged = false;
      const nextEdges = removedNodeIds.size > 0
        ? state.edges.filter((edge) => {
            const keep = !removedNodeIds.has(edge.sourceInstanceId) && !removedNodeIds.has(edge.targetInstanceId);
            if (!keep) {
              edgesChanged = true;
            }
            return keep;
          })
        : state.edges;

      const selectionChanged = selectionTouched && nextSelectedNodeId !== state.selectedNodeId;
      if (!nodesChanged && !edgesChanged && !selectionChanged) {
        return state;
      }

      return {
        nodes: nextNodes,
        edges: nextEdges,
        selectedNodeId: nextSelectedNodeId,
      };
    });
  },
  applyFlowEdgeChanges: (changes) => {
    if (changes.length === 0) {
      return;
    }

    const removedEdgeIds = new Set(changes.filter((change) => change.type === 'remove').map((change) => change.id));
    if (removedEdgeIds.size === 0) {
      return;
    }

    set((state) => {
      const nextEdges = state.edges.filter((edge) => !removedEdgeIds.has(edge.id));
      if (nextEdges.length === state.edges.length) {
        return state;
      }
      return {
        edges: nextEdges,
      };
    });
  },
  selectNode: (nodeId) => {
    set({ selectedNodeId: nodeId });
  },
  renameNodeInstanceId: (nodeId, value) => {
    const state = get();
    const instanceId = value.trim();
    if (!instanceId) return { ok: false, error: 'Enter an instance ID.' };
    if (!/^[A-Za-z0-9_]+$/.test(instanceId)) return { ok: false, error: 'Use only ASCII letters (A–Z, a–z), digits (0–9), and underscores (_).' };
    if (!state.nodes.some((node) => node.instanceId === nodeId)) return { ok: false, error: 'The block no longer exists.' };
    if (instanceId === nodeId) return { ok: true, instanceId };
    if (state.nodes.some((node) => node.instanceId === instanceId)) return { ok: false, error: 'Another block already uses this instance ID.' };

    if (reservedNodeIds(state).has(instanceId)) return { ok: false, error: 'An unresolved instrument still references this ID.' };
    const studioPanels = state.studioPanels.map((panel) => ({
      ...panel,
      ...(panel.kind !== 'control' && panel.bindings ? { bindings: remapTargets(panel.bindings, nodeId, instanceId) } : {}),
      ...(panel.nodeId === nodeId ? { nodeId: instanceId } : {}),
      ...(panel.kind === 'control' ? { widgets: panel.widgets.map((widget) =>
        widget.binding.kind === 'parameter' && widget.binding.nodeId === nodeId
          ? { ...widget, binding: { ...widget.binding, nodeId: instanceId } } : widget) } : {}),
    }));
    set({
      nodes: state.nodes.map((node) => node.instanceId === nodeId ? { ...node, instanceId } : node),
      edges: state.edges.map((edge) => {
        if (edge.sourceInstanceId !== nodeId && edge.targetInstanceId !== nodeId) return edge;
        const sourceInstanceId = edge.sourceInstanceId === nodeId ? instanceId : edge.sourceInstanceId;
        const targetInstanceId = edge.targetInstanceId === nodeId ? instanceId : edge.targetInstanceId;
        // Only regenerate IDs created by our endpoint-based factory; authored IDs remain stable.
        const candidateId = edge.id === createEdgeId(edge.sourceInstanceId, edge.targetInstanceId, edge.sourcePort, edge.targetPort)
          ? createEdgeId(sourceInstanceId, targetInstanceId, edge.sourcePort, edge.targetPort) : edge.id;
        const id = state.edges.some((other) => other !== edge && other.id === candidateId) ? edge.id : candidateId;
        return { ...edge, id, sourceInstanceId, targetInstanceId };
      }),
      selectedNodeId: state.selectedNodeId === nodeId ? instanceId : state.selectedNodeId,
      studioPanels,
      nextNodeSequence: Math.max(state.nextNodeSequence, nodeSequenceAfterInstanceId(instanceId)),
    });
    return { ok: true, instanceId };
  },
  setNodePosition: (nodeId, position) => {
    set((state) => ({
      nodes: state.nodes.map((node) =>
        node.instanceId === nodeId ? { ...node, position: { ...position } } : node,
      ),
    }));
  },
  setNodeExecutionMode: (nodeId, executionMode) => {
    set((state) => ({
      nodes: state.nodes.map((node) =>
        node.instanceId === nodeId
          ? {
              ...node,
              executionMode,
            }
          : node,
      ),
    }));
  },
  rotateNodes: (nodeIds, direction, sizes) => {
    set((state) => {
      const selectedIds = new Set(nodeIds);
      const rotated = new Map(rotateGraphNodes(
        state.nodes.filter((node) => selectedIds.has(node.instanceId)), direction, sizes,
      ).map((node) => [node.instanceId, node]));
      return { nodes: state.nodes.map((node) => rotated.get(node.instanceId) ?? node) };
    });
  },
  setNodeRotation: (nodeId, rotation) => {
    set((state) => ({
      nodes: state.nodes.map((node) =>
        node.instanceId === nodeId
          ? {
              ...node,
              rotation,
            }
          : node,
      ),
    }));
  },
  removeNode: (nodeId) => {
    set((state) => ({
      nodes: state.nodes.filter((node) => node.instanceId !== nodeId),
      edges: state.edges.filter(
        (edge) => edge.sourceInstanceId !== nodeId && edge.targetInstanceId !== nodeId,
      ),
      selectedNodeId: state.selectedNodeId === nodeId ? null : state.selectedNodeId,
    }));
  },
  addEdge: ({ sourceInstanceId, targetInstanceId, sourcePort, targetPort }) => {
    if (sourceInstanceId === targetInstanceId) {
      return;
    }

    const edgeId = createEdgeId(sourceInstanceId, targetInstanceId, sourcePort, targetPort);

    set((state) => {
      const duplicateExists = state.edges.some((edge) => edge.id === edgeId);
      if (duplicateExists) {
        return state;
      }

      const edge: EditorGraphEdge = {
        id: edgeId,
        sourceInstanceId,
        targetInstanceId,
        sourcePort,
        targetPort,
      };

      return {
        edges: [...state.edges, edge],
      };
    });
  },
  removeEdge: (edgeId) => {
    set((state) => ({
      edges: state.edges.filter((edge) => edge.id !== edgeId),
    }));
  },
  updateNodeParameter: (instanceId, parameterName, value) => {
    set((state) => ({
      nodes: state.nodes.map((node) => {
        if (node.instanceId !== instanceId) {
          return node;
        }

        return {
          ...node,
          parameters: {
            ...node.parameters,
            [parameterName]: { value, bindingKind: 'literal' },
          },
        };
      }),
    }));
  },
  updateNodeParameters: (instanceId, parameterValues) => {
    const parameters: EditorNodeParameterDrafts = Object.entries(parameterValues).reduce(
      (acc, [name, value]) => {
        acc[name] = { value, bindingKind: 'literal' };
        return acc;
      },
      {} as EditorNodeParameterDrafts,
    );

    set((state) => ({
      nodes: state.nodes.map((node) => {
        if (node.instanceId !== instanceId) {
          return node;
        }

        return {
          ...node,
          parameters,
        };
      }),
    }));
  },
  updateNodeParameterBinding: (instanceId, parameterName, binding) => {
    set((state) => ({
      nodes: state.nodes.map((node) => {
        if (node.instanceId !== instanceId) {
          return node;
        }

        return {
          ...node,
          parameters: {
            ...node.parameters,
            [parameterName]:
              binding.kind === 'literal'
                ? { value: String(binding.value), bindingKind: 'literal' }
                : { value: binding.expr, bindingKind: 'expression' },
          },
        };
      }),
    }));
  },
  updateNodeParameterBindings: (instanceId, parameterValues) => {
    set((state) => ({
      nodes: state.nodes.map((node) => {
        if (node.instanceId !== instanceId) {
          return node;
        }

        const nextParameters: EditorNodeParameterDrafts = {
          ...node.parameters,
        };

        Object.entries(parameterValues).forEach(([name, binding]) => {
          if (binding === undefined) {
            delete nextParameters[name];
            return;
          }
          nextParameters[name] =
            binding.kind === 'literal'
              ? { value: String(binding.value), bindingKind: 'literal' }
              : { value: binding.expr, bindingKind: 'expression' };
        });

        return {
          ...node,
          parameters: nextParameters,
        };
      }),
    }));
  },
  ensureNodeParametersInitialized: (instanceId, blockDetails) => {
    set((state) => ({
      nodes: state.nodes.map((node) => {
        if (node.instanceId !== instanceId) {
          return node;
        }

        if (Object.keys(node.parameters).length > 0) {
          return node;
        }

        return {
          ...node,
          parameters: buildInitialParameterDrafts(blockDetails),
        };
        }),
    }));
  },
  addVariable: (input) => {
    let createdId = '';
    set((state) => {
      const variables = state.studioVariables;
      const existingNames = new Set([...reservedVariableNames(state), ...variables.map(variable => variable.name)]);
      const nextName =
        input?.name !== undefined
          ? createUniqueVariableName(existingNames, input.name)
          : createNextVariableName(existingNames);

      createdId = allocateWorkspaceId('variable', variables);
      return {
        studioVariables: [
          ...variables,
          {
            id: createdId,
            name: nextName,
            binding: input?.binding ?? { kind: 'literal', value: 0 },
          },
        ],
      };
    });
    return createdId;
  },
  updateVariable: (variableId, patch) => {
    set((state) => {
      const variables = state.studioVariables;
      const index = variables.findIndex((variable) => variable.id === variableId);
      if (index < 0) {
        return state;
      }

      const current = variables[index];
      const desiredName = (patch.name ?? current.name).trim() || current.name;
      const namesInUse = new Set(variables.filter((variable) => variable.id !== variableId).map((variable) => variable.name));
      for (const name of reservedVariableNames(state)) if (name !== current.name) namesInUse.add(name);
      const nextName = createUniqueVariableName(namesInUse, desiredName);

      const nextVariables = [...variables];
      nextVariables[index] = {
        ...current,
        ...patch,
        ...(patch.binding && (patch.binding.kind !== 'literal' || patch.binding.value === null) ? { argument: undefined } : {}),
        name: nextName,
      };

      return {
        studioVariables: nextVariables,
        studioPanels: nextName === current.name ? state.studioPanels : state.studioPanels.map(panel =>
          panel.kind === 'control' ? { ...panel, widgets: panel.widgets.map(widget =>
            widget.binding.kind === 'variable' && widget.binding.variableName === current.name
              ? { ...widget, binding: { ...widget.binding, variableName: nextName } }
              : widget) } : panel),
      };
    });
  },
  removeVariable: (variableId) => {
    set((state) => ({
      studioVariables: state.studioVariables.filter((variable) => variable.id !== variableId),
    }));
  },
  copyNodesToClipboard: (nodeIds, sourceGraphId) => {
    set((state) => {
      const clipboard = buildGraphClipboardPayload(state.nodes, state.edges, nodeIds);
      if (!clipboard) {
        return {};
      }

      return {
        clipboard: { ...clipboard, sourceGraphId },
        clipboardPasteSequence: 0,
      };
    });
  },
  pasteClipboard: (targetPosition) => {
    const state = get();
    if (!state.clipboard) {
      return null;
    }

    const pasted = pasteGraphClipboardPayload(state.clipboard, {
      existingNodeIds: [...reservedNodeIds(state)],
      existingStreamIds: state.nodes.flatMap(node =>
        node.stream && node.parameters.stream_id ? [node.parameters.stream_id.value] : []),
      pasteSequence: state.clipboardPasteSequence,
      targetPosition,
    });

    if (pasted.nodes.length === 0) {
      return null;
    }

    set((current) => ({
      nodes: [...current.nodes, ...pasted.nodes.map(ensureEditorNodeIdentity)],
      ...panelsAfterInsertion(current, pasted.nodes),
      edges: [...current.edges, ...pasted.edges],
      selectedNodeId: pasted.selectedNodeIds[0] ?? current.selectedNodeId,
      clipboardPasteSequence: current.clipboardPasteSequence + 1,
    }));

    return { nodeIds: pasted.selectedNodeIds };
  },
}));
