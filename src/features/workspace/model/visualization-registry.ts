import { producers, supportedContracts, type ProducerKind, type StreamContract } from '../../graph-editor/runtime/producer-contracts';
import { spectrumContracts, type SpectrumOptions } from './declarative-contracts';
import type { StudioDataPanelSpec } from '../../graph-document/model/studio-workspace';

const builtinRenderers = ['plot', 'scalar', 'status', 'audio', 'image'] as const;
export type RendererId = typeof builtinRenderers[number];

export function isBuiltinRenderer(id: string): id is RendererId {
  return builtinRenderers.some(renderer => renderer === id);
}

export type VisualizationAssociation = {
  visualizationId: string;
  bindingId?: string;
  title?: string;
  parameters?: SpectrumOptions;
  kind: StudioDataPanelSpec['kind'];
  module?: {
    url: string;
    sha256: string;
    configVersion: number;
    read: readonly string[];
    write: readonly string[];
  };
  rendererId: string;
  contracts: readonly (StreamContract & { decoderId?: string })[];
};

const registry = new Map<string, VisualizationAssociation[]>();

function register(blockTypes: readonly string[], view: VisualizationAssociation) {
  for (const type of blockTypes) registry.set(type, [...(registry.get(type) ?? []), view]);
}

function builtin(
  producer: ProducerKind, kind: StudioDataPanelSpec['kind'], rendererId: RendererId,
  visualizationId = `builtin.${producer}`,
) {
  const { blockTypes } = producers[producer];
  register(blockTypes, {
    visualizationId, kind, rendererId,
    contracts: producer === 'spectrum' ? spectrumContracts
      : supportedContracts(producer).map(contract => ({ ...contract, decoderId: contract.payloadFormat })),
  });
}

export function defaultVisualization(type: string, persistence?: unknown) {
  const views = visualizationsFor(type).filter(view => !view.bindingId);
  const requested = /^(true|yes|on|1)$/i.test(String(persistence));
  return (requested && views.find(view => view.visualizationId === 'builtin.phosphor')) || views[0];
}

builtin('series', 'series', 'plot');
builtin('xy', 'series2d', 'plot');
builtin('dataset', 'series2d', 'plot');
builtin('spectrum', 'series2d', 'plot');
builtin('spectrum', 'histogram', 'plot', 'builtin.phosphor');
builtin('waterfall', 'waterfall', 'plot');
builtin('scalar', 'scalar', 'scalar');
builtin('status', 'status', 'status');
builtin('image', 'image', 'image');
builtin('audio', 'audio', 'audio');

let catalogErrors: readonly string[] = [];
export function unavailableReason(id: string) {
  const pkg = id.split('/')[0];
  return catalogErrors.find(error => error.includes(id)) ??
    catalogErrors.find(error => error.includes(pkg + '@') || error.endsWith(' ' + pkg)) ??
    (id.includes('/') ? 'Provider missing or disabled. Check the installed version and enabled index, then reload.'
      : 'Check the saved visualization and producer type.');
}

export function installDeclarativeAssociations(associations: readonly { blockType: string; view: VisualizationAssociation }[], errors: readonly string[] = []) {
  catalogErrors = errors;
  for (const [type, views] of registry) {
    const builtins = views.filter(view => !view.bindingId);
    if (builtins.length) registry.set(type, builtins);
    else registry.delete(type);
  }
  for (const { blockType, view } of associations) register([blockType], view);
}

export function visualizationLibrary() {
  const views = new Map<string, VisualizationAssociation>();
  for (const entries of registry.values()) {
    for (const view of entries) views.set(view.bindingId ?? view.visualizationId, view);
  }
  return views;
}

export function visualizationsFor(blockTypeId: string): readonly VisualizationAssociation[] {
  return registry.get(blockTypeId) ?? [];
}

export function resolveVisualization(blockTypeId: string, panel: StudioDataPanelSpec) {
  return visualizationsFor(blockTypeId).find(view =>
    view.visualizationId === panel.visualizationId && view.bindingId === panel.bindingId && view.kind === panel.kind);
}
