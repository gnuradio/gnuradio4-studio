import { resolveRoles } from '../application/runtime/block-roles';
import type { BindingDeclaration } from '../../../sdk/extension';
import type { BlockDetails } from '../../lib/api/block-details';
import { blockEditors, panelExtensions, type ExtensionDefinition } from './model/panel-extensions';
import { defaultVisualization, visualizationsFor, type VisualizationAssociation } from './model/visualization-registry';
import type { StreamContract } from '../graph-editor/runtime/producer-contracts';
import { compatibleView, eligibleVisualizations } from './model/declarative-authoring';
import { buildControlWidgetDraft, getCompatibleControlWidgetInputKinds, isControlWidgetParameterTarget } from '../control-panels/control-panel-authoring';
import { resolveBinding, type BindingGraph } from '../application/runtime/named-bindings';
import { allocateWorkspaceId, type SavedPanelBinding, type StudioControlPanelSpec, type StudioDataPanelSpec, type StudioPanelSpec } from '../graph-document/model/studio-workspace';
import { useEditorStore } from '../graph-editor/store/editorStore';
import type { EditorGraphNode } from '../graph-editor/model/types';

export type ControlKind = 'number' | 'slider' | 'boolean';

export function controlFields(graph: BindingGraph, nodes: readonly EditorGraphNode[], kind?: ControlKind, selectedId?: string) {
  return graph.nodes.flatMap(node => {
    if (selectedId && node.id !== selectedId) return [];
    const authored = nodes.find(row => row.instanceId === node.id)?.parameters;
    return node.parameters.flatMap(parameter => {
      if (!authored || authored[parameter.name]?.bindingKind === 'expression' ||
          (!authored[parameter.name] && (parameter.required || parameter.defaultValue === undefined)) || !isControlWidgetParameterTarget(parameter) ||
          (kind && !getCompatibleControlWidgetInputKinds(parameter).includes(kind)) ||
          !resolveBinding(graph, { kind: 'parameter', access: 'write' },
            { kind: 'parameter', nodeId: node.id, name: parameter.name })) return [];
      return [{ nodeId: node.id, parameter, key: JSON.stringify([node.id, parameter.name]) }];
    });
  });
}

export function addControl(field: ReturnType<typeof controlFields>[number], inputKind: ControlKind) {
  const { studioPanels, setStudioPanels } = useEditorStore.getState();
  const widget = buildControlWidgetDraft(field);
  const instruments = studioPanels.flatMap(p => p.kind === 'control' ? p.widgets : []);
  const panel: StudioControlPanelSpec = {
    id: allocateWorkspaceId('panel', studioPanels), kind: 'control', visible: true,
    title: field.nodeId + ' · ' + field.parameter.name,
    widgets: [{ ...widget, inputKind, id: allocateWorkspaceId('widget', instruments) }],
  };
  setStudioPanels([...studioPanels, panel]);
  return panel.id;
}

export function compatibleChoices(graph: BindingGraph, spec: BindingDeclaration) {
  const rows: { label: string; target: SavedPanelBinding }[] = [];
  if (spec.kind === 'variable') {
    for (const variable of graph.variables) {
      rows.push({ label: variable.name, target: { kind: 'variable', variableId: variable.id } });
    }
  } else {
    for (const node of graph.nodes) {
      if (spec.kind === 'measurement') {
        rows.push({ label: node.id, target: { kind: 'measurement', nodeId: node.id } });
      } else {
        for (const field of node.parameters) {
          rows.push({ label: node.id + ' · ' + field.label, target: { kind: 'parameter', nodeId: node.id, name: field.name } });
        }
      }
    }
  }
  return rows.filter(row => resolveBinding(graph, spec, row.target));
}

export function canBindPanel(graph: BindingGraph, definition: ExtensionDefinition) {
  const roles = resolveRoles(graph, definition, {});
  if (roles.some(role => !role.optional && !role.candidates.length)) return false;
  return Object.entries(definition.bindings).every(([name, spec]) => spec.optional ||
    roles.some(role => role.slots.includes(name)) || (spec.kind !== 'variable' && spec.self) || compatibleChoices(graph, spec).length > 0);
}

export function editorOwners(graph: BindingGraph, definition: ExtensionDefinition) {
  return graph.nodes.filter(node => definition.blockTypes?.includes(node.type) &&
    Object.values(definition.bindings).every(spec => spec.optional || spec.kind === 'variable' ||
      !spec.self || resolveBinding(graph, spec, undefined, node.id)));
}

export function selfBound(graph: BindingGraph, definition: ExtensionDefinition, nodeId: string) {
  return Object.values(definition.bindings).every(spec => spec.optional ||
    (spec.kind !== 'variable' && spec.self && resolveBinding(graph, spec, undefined, nodeId)));
}

export function graphEditors(graph: BindingGraph, panels: readonly StudioPanelSpec[], shown: (p: StudioPanelSpec) => boolean) {
  const editors = blockEditors();
  return graph.nodes.flatMap(node => editors.flatMap(view => {
    if (!view.blockTypes?.includes(node.type) || !selfBound(graph, view, node.id)) return [];
    const matches = panels.filter((p): p is StudioDataPanelSpec =>
      p.kind === 'visualization' && !!p.bindings && p.nodeId === node.id && p.visualizationId === view.key);
    return [{ key: 'editor:' + JSON.stringify([node.id, view.key]), node, view,
      panel: matches.find(shown) ?? matches[0] }];
  }));
}

export function editorPanel(panels: readonly StudioPanelSpec[], view: ExtensionDefinition, nodeId: string,
  bindings: StudioDataPanelSpec['bindings'] = {}): StudioDataPanelSpec {
  return {
    id: allocateWorkspaceId('panel', panels), kind: 'visualization', visible: true, previewOnCanvas: false,
    nodeId, bindings, visualizationId: view.key, title: view.title + (nodeId ? ' · ' + nodeId : ''),
  };
}

export function visualizationPanel(panels: readonly StudioPanelSpec[], node: EditorGraphNode,
  view: VisualizationAssociation): StudioDataPanelSpec {
  return {
    id: allocateWorkspaceId('panel', panels), nodeId: node.instanceId, kind: view.kind,
    visualizationId: view.visualizationId, bindingId: view.bindingId, title: view.title ?? visualizationTitle(view) + ' · ' + node.instanceId,
    visible: true, previewOnCanvas: false,
  };
}

export const viewKey = (view: VisualizationAssociation) => view.bindingId ?? view.visualizationId;

export type ProducerProps = {
  nodes: readonly EditorGraphNode[];
  details: ReadonlyMap<string, BlockDetails>;
  transportFor: (node: EditorGraphNode) => string;
  onAddContract: (node: EditorGraphNode, contract: StreamContract) => void;
};

export function visualizationSources({ nodes, details, transportFor }: ProducerProps, key?: string) {
  return nodes.flatMap(node => {
    const meta = details.get(node.blockTypeId);
    const views = meta ? eligibleVisualizations(meta) : visualizationsFor(node.blockTypeId).filter(view => !view.bindingId);
    if (!views.length) return [];
    if (key === undefined) return node.stream ? [{ node, views }] : [];
    const view = views.find(view => viewKey(view) === key);
    if (!view || (node.stream && !compatibleView(view, node.stream, transportFor(node)))) return [];
    return [{ node, views }];
  });
}

export type VisualizationSource = ReturnType<typeof visualizationSources>[number];

const titles: Record<string, string> = {
  'builtin.series': 'Waveform', 'builtin.xy': 'XY plot', 'builtin.dataset': 'Data set',
  'builtin.spectrum': 'Spectrum', 'builtin.phosphor': 'Persistence spectrum',
  'builtin.waterfall': 'Waterfall', 'builtin.scalar': 'Scalar', 'builtin.status': 'Status',
  'builtin.image': 'Image', 'builtin.audio': 'Audio',
};

export function visualizationTitle(view: VisualizationAssociation) {
  return view.title ?? titles[viewKey(view)] ?? viewKey(view);
}

// A measurement slot on an editor or rack is not a standalone sink view.
export function graphSinks({ nodes, details, transportFor }: Pick<ProducerProps, 'nodes' | 'details' | 'transportFor'>,
  panels: readonly StudioPanelSpec[]) {
  const direct = new Map<string, StudioDataPanelSpec[]>();
  for (const panel of panels) {
    if (panel.kind === 'control' || panel.bindings) continue;
    const rows = direct.get(panel.nodeId) ?? [];
    rows.push(panel);
    direct.set(panel.nodeId, rows);
  }
  return nodes.flatMap(node => {
    const registered = visualizationsFor(node.blockTypeId);
    if (!registered.length) return [];
    const meta = details.get(node.blockTypeId);
    const views = meta ? eligibleVisualizations(meta) : registered.filter(view => !view.bindingId);
    const transport = transportFor(node);
    const choices = views.filter(view => !node.stream || compatibleView(view, node.stream, transport));
    const preferred = defaultVisualization(node.blockTypeId, node.parameters.persistence?.value);
    const quickView = choices.find(view => view === preferred) ?? (choices.length === 1 ? choices[0] : undefined);
    return [{ node, transport, views, choices, quickView, panels: direct.get(node.instanceId) ?? [] }];
  });
}

// Match the authored association, never a display title or a measurement slot.
export function unsavedSources(props: ProducerProps, key: string, panels: readonly StudioPanelSpec[]) {
  return visualizationSources(props, key).filter(({ node, views }) => {
    const view = views.find(v => viewKey(v) === key)!;
    return !panels.some(p => p.kind !== 'control' && !p.bindings && p.nodeId === node.instanceId &&
      p.visualizationId === view.visualizationId && p.bindingId === view.bindingId && p.kind === view.kind);
  }).sort((a, b) => Number(!!b.node.stream) - Number(!!a.node.stream));
}

export function availableExtensions(graph: BindingGraph, panels: readonly StudioPanelSpec[]) {
  return [...blockEditors(), ...panelExtensions()].flatMap(view => {
    const owners = view.blockTypes ? editorOwners(graph, view) : [{ id: '' }];
    const remaining = owners.filter(node => !panels.some(p => p.kind !== 'control' && p.bindings &&
      p.nodeId === node.id && p.visualizationId === view.key));
    if (!remaining.length || !canBindPanel(graph, view)) return [];
    return remaining.map(({ id }) => ({
      key: 'extension:' + JSON.stringify([view.key, id]),
      view, nodeId: id, automatic: !!id && selfBound(graph, view, id),
    }));
  });
}

export function matchesInstrument(query: string, ...fields: (string | undefined)[]) {
  const haystack = fields.join(' ').toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(token => haystack.includes(token));
}
