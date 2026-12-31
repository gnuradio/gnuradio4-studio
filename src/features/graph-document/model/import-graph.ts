import { parseGraphDocument } from './schema';
import { normalizeStudioLayoutSpec } from './studio-layout';
import type { StudioLayoutNode, StudioPanelSpec } from './studio-workspace';
import { defaultStream } from '../../graph-editor/runtime/producer-contracts';
import { toShortBlockName } from '../../graph-editor/model/presentation';
import { defaultVisualization, visualizationsFor } from '../../workspace/model/visualization-registry';
import { GRAPH_DOCUMENT_FORMAT, GRAPH_DOCUMENT_VERSION } from './types';

// Limit legacy inference to the import boundary. The editor and runtime
// only receive graphs validated by the current document schema.
export function importGraphText(content: string) {
  let doc;
  try {
    doc = JSON.parse(content);
  } catch {
    throw new Error('Failed to parse/open file: invalid JSON content.');
  }
  if (doc?.format !== GRAPH_DOCUMENT_FORMAT || doc.version !== 1) {
    return { document: parseGraphDocument(doc), upgraded: false };
  }
  if (!doc.metadata || !Array.isArray(doc.graph?.nodes) || !Array.isArray(doc.graph.edges)) {
    throw new Error('Invalid version 1 graph. Expected metadata, nodes and edges.');
  }
  doc.metadata.studio ??= { panels: [] };
  const studio = doc.metadata.studio;
  studio.panels ??= [];
  const panels: StudioPanelSpec[] = studio.panels;
  const ids = new Set(panels.map(panel => panel.id));
  const blocks = new Map<string, string>();
  const persistent = new Set<string>();
  const aliases = new Map<string, string>();
  const savedNodes = new Set(panels.map(panel => panel.nodeId));

  for (const node of doc.graph.nodes) {
    if (blocks.has(node.id)) throw new Error(`Duplicate node ID: ${node.id}`);
    blocks.set(node.id, node.blockType);
    if (defaultVisualization(node.blockType, node.parameters?.persistence?.value)?.kind === 'histogram') persistent.add(node.id);
    node.stream = defaultStream(node.blockType);
    // The early v1 writer stored literal strings under this tag.
    for (const param of Object.values<{ kind: string; value?: unknown; expr?: unknown }>(node.parameters ?? {})) {
      if (param.kind === 'expression' && param.expr === undefined && typeof param.value === 'string') {
        param.kind = 'literal';
      }
    }
  }
  for (const panel of panels) {
    if (panel.kind === 'control') continue;
    const generated = `studio-panel:${panel.nodeId}`;
    if (!ids.has(generated) && !aliases.has(generated)) aliases.set(generated, panel.id);
    const type = blocks.get(panel.nodeId);
    if (persistent.has(panel.nodeId) && panel.kind === 'series2d') panel.kind = 'histogram';
    const view = type && visualizationsFor(type).find(candidate => !candidate.bindingId && candidate.kind === panel.kind);
    if (!view) throw new Error(`Cannot map panel "${panel.id}" (${panel.kind}) on node "${panel.nodeId}".`);
    panel.visualizationId = view.visualizationId;
    delete panel.bindingId;
  }

  // v1 filled gaps even with an empty panel list. Keep saved IDs and resolve
  // generated layout references only when no authored panel owns that ID.
  for (const node of [...doc.graph.nodes].sort((a, b) => a.id.localeCompare(b.id))) {
    const view = defaultVisualization(node.blockType, persistent.has(node.id));
    if (!view) continue;
    if (savedNodes.has(node.id)) continue;
    let id = `studio-panel:${node.id}`;
    for (let n = 2; ids.has(id); n++) id = `studio-panel-${n}:${node.id}`;
    ids.add(id);
    panels.push({
      id, nodeId: node.id, kind: view.kind, visualizationId: view.visualizationId,
      title: toShortBlockName(node.title ?? node.blockType, node.blockType),
      visible: true, previewOnCanvas: false,
    });
  }
  if (studio.layout) {
    const resolve = (id: string) => aliases.get(id) ?? id;
    function repair(node: StudioLayoutNode) {
      if (node.kind === 'pane') node.panelId = resolve(node.panelId);
      else node.children.forEach(repair);
    }
    repair(studio.layout.root);
    if (studio.layout.activePanelId) studio.layout.activePanelId = resolve(studio.layout.activePanelId);
    studio.layout = normalizeStudioLayoutSpec(studio.layout, [...ids]);
  }
  return { document: parseGraphDocument({ ...doc, version: GRAPH_DOCUMENT_VERSION }), upgraded: true };
}
