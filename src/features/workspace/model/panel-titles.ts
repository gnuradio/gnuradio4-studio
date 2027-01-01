import { catalogInstancePrefix } from '../../graph-editor/model/nodeFactory';
import type { StudioPanelSpec } from '../../graph-document/model/studio-workspace';
import { toShortBlockName } from '../../graph-editor/model/presentation';

type PanelTitleSourceNode = {
  instanceId: string;
  blockTypeId: string;
  displayName: string;
};

export function buildDisambiguatedPanelTitles(
  nodes: readonly PanelTitleSourceNode[],
): Map<string, string> {
  return new Map(
    nodes.map((node) => {
      return [node.instanceId, toShortBlockName(node.displayName, node.blockTypeId)];
    }),
  );
}

// Keep the distinguishing sequence visible in a narrow sidebar. This is only
// display text. Bindings and saved titles always retain their original IDs.
export function sinkInstanceLabel(id: string, type: string) {
  const prefix = catalogInstancePrefix(type);
  const suffix = id.slice(prefix.length);
  return id.startsWith(prefix) && /^\d+$/.test(suffix) ? '#' + suffix + ' · ' + toShortBlockName('', type) : id;
}

export function instrumentLabel(panel: StudioPanelSpec, type?: string) {
  if (type && panel.kind !== 'control' && !panel.bindings &&
      (!panel.title || panel.title === toShortBlockName('', type))) {
    const label = sinkInstanceLabel(panel.nodeId, type);
    if (label !== panel.nodeId) return label;
  }
  return panel.title || panel.nodeId || panel.id;
}
