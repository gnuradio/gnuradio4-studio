import { resolveRoles } from './runtime/block-roles';
import { panelExtension } from '../workspace/model/panel-extensions';
import { resolveBinding, type ResolvedTarget } from './runtime/named-bindings';
import { derivePlotPanelSpec } from './plotting/model/panel-spec';
import type { PlotDecoder, PlotPanelSpec } from './plotting/model/types';
import { spectrumPlotParameters } from '../workspace/model/declarative-contracts';
import { isBuiltinRenderer, resolveVisualization, unavailableReason, type RendererId, type VisualizationAssociation } from '../workspace/model/visualization-registry';
import type { WorkspacePanelViewModel } from '../workspace/workspace-view';

type External = { external?: VisualizationAssociation };
export type PanelPlan =
  | { rendererId: 'extension'; definition: NonNullable<ReturnType<typeof panelExtension>>; targets: Record<string, ResolvedTarget> }
  | { unavailable: string }
  | { rendererId: Exclude<RendererId, 'plot'> | 'control' }
  | { rendererId: 'module'; external: VisualizationAssociation; wire: 'binary' | 'text' | 'json' }
  | (External & { rendererId: 'plot'; spec: PlotPanelSpec; decoderId: PlotDecoder; wire: 'binary' | 'json' });

function plotDecoder(id?: string): id is PlotDecoder {
  return id === 'series-window-json-v1' || id === 'series2d-xy-json-v1' || id === 'dataset-xy-json-v1' ||
    id === 'spectrum-binary-v1' || id === 'waterfall-spectrum-json-v1' || id === 'waterfall-spectrum-binary-v1' || id === 'waterfall-rows-binary-v1';
}

export function planPanel(entry: WorkspacePanelViewModel, audioOwners: Set<string>): PanelPlan {
  const { panel, nodeBlockTypeId, bindingTransport, producerStream } = entry;
  if (panel.kind === 'control') return { rendererId: 'control' };
  if (panel.bindings) {
    const view = panelExtension(panel.visualizationId);
    const graph = entry.graph;
    if (!view || !graph) return { unavailable: 'Extension unavailable · ' + panel.visualizationId + ' · Review installed packages and reload.' };
    const owner = graph.nodes.find(node => node.id === panel.nodeId);
    if (view.blockTypes && (!owner || !view.blockTypes.includes(owner.type))) {
      return { unavailable: 'Missing or incompatible block ' + panel.nodeId + ' · Requires ' + view.blockTypes.join(' or ') };
    }
    const roles = resolveRoles(graph, view, panel.bindings);
    const missing = roles.find(role => role.issue && !role.optional);
    if (missing) return { unavailable: missing.role.title + ' · ' + missing.issue + ' Edit connections in Design.' };
    const targets: Record<string, ResolvedTarget> = Object.create(null);
    for (const [name, field] of Object.entries(view.bindings)) {
      if (roles.some(role => role.issue && role.slots.includes(name))) continue;
      const target = resolveBinding(graph, field, panel.bindings[name], panel.nodeId);
      if (target) targets[name] = target;
      else if (!field.optional) {
        const saved = panel.bindings[name];
        const hint = 'Check the saved binding for ' + name + ' in Design.';
        if (field.kind === 'measurement' && saved?.kind === 'measurement') {
          const source = graph.nodes.find(n => n.id === saved.nodeId);
          if (!source) return { unavailable: hint + ' Missing source ' + saved.nodeId + '.' };
          const candidates = field.sources?.filter(item => item.blockType === source.type);
          if (candidates && !candidates.length) {
            return { unavailable: hint + ' Source ' + source.type + ' requires ' + field.sources?.map(s => s.blockType).join(' or ') + '.' };
          }
          const mismatches = candidates?.map(candidate => Object.entries(candidate.settings ?? {})
            .filter(([key, value]) => source.values[key] !== value)
            .map(([key, value]) => key + ' requires ' + value + ' (current ' + (source.values[key] ?? 'unknown') + ')').join(', '));
          if (mismatches?.length && mismatches.every(Boolean)) {
            return { unavailable: hint + ' ' + source.id + ' · ' + mismatches.join(' or ') };
          }
          const actual = source.stream?.contracts.find(c => c.transport === source.values.transport);
          return { unavailable: hint + ' Expected ' + field.format + ' · ' + source.id + ' offers ' +
            (actual?.payloadFormat ?? 'no matching transport') + '. Check the running session.' };
        }
        return { unavailable: hint };
      }
    }
    return { rendererId: 'extension', definition: view, targets };
  }
  const view = resolveVisualization(nodeBlockTypeId ?? '', panel);
  if (!view) {
    const id = panel.bindingId ?? panel.visualizationId ?? panel.kind;
    return { unavailable: 'Visualization unavailable · ' + id + ' · ' + unavailableReason(id) };
  }
  if (!isBuiltinRenderer(view.rendererId) && !(view.rendererId === 'module' && view.module)) {
    return { unavailable: `Visualization implementation unavailable: ${view.rendererId}` };
  }
  if (!view.module && (panel.invalidPlotStyle !== undefined || panel.config !== undefined || panel.configVersion !== undefined)) {
    return { unavailable: 'Unsupported visualization configuration. The original settings are preserved.' };
  }
  const saved = producerStream?.contracts.find(contract => contract.transport === bindingTransport);
  const accepted = view.contracts.find(contract => contract.transport === bindingTransport &&
    (!saved || saved.wire === contract.wire && saved.payloadFormat === contract.payloadFormat));
  if (entry.bindingStatus === 'configured' || view.bindingId) {
    if (!accepted || !saved) {
      return { unavailable: 'The saved stream contract does not match this visualization.' };
    }
    if (view.rendererId === 'audio' && bindingTransport === 'websocket') {
      const key = JSON.stringify([entry.bindingSessionId, panel.nodeId]);
      if (audioOwners.has(key)) return { unavailable: 'Another panel is displaying this WebSocket stream.' };
      audioOwners.add(key);
    }
  }
  if (view.rendererId === 'module') {
    if (accepted?.payloadFormat === 'waterfall-rows-binary-v1') {
      return { unavailable: 'Incremental rows require the native waterfall. Choose complete snapshots for this module.' };
    }
    return accepted ? { rendererId: 'module', external: view, wire: accepted.wire } : { unavailable: 'No module contract.' };
  }
  if (view.rendererId !== 'plot') return { rendererId: view.rendererId as Exclude<RendererId, 'plot'> };
  const contract = accepted ?? view.contracts[0];
  const spec = derivePlotPanelSpec(view.bindingId ? {
    ...entry, nodeDisplayName: view.title ?? entry.nodeDisplayName,
    nodeParameters: spectrumPlotParameters(view.parameters ?? {}, entry.bindingParameters ?? {}),
  } : entry);
  if (!spec || !plotDecoder(contract?.decoderId) || contract.wire === 'text') return { unavailable: 'Unsupported plot decoder.' };
  return { rendererId: 'plot', spec, decoderId: contract.decoderId, wire: contract.wire,
    ...(view.bindingId ? { external: view } : {}) };
}
