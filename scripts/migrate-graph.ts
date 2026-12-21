// Offline only. Keep version 1 inference out of Studio's document reader.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseGraphDocument } from '../src/features/graph-document/model/schema';
import { normalizeStudioLayoutSpec } from '../src/features/graph-document/model/studio-layout';
import type { StudioLayoutNode, StudioPanelSpec } from '../src/features/graph-document/model/studio-workspace';
import { defaultStream } from '../src/features/graph-editor/runtime/producer-contracts';
import { toShortBlockName } from '../src/features/graph-editor/model/presentation';
import { defaultVisualization, visualizationsFor } from '../src/features/workspace/model/visualization-registry';

function convert(input: string) {
  const doc = JSON.parse(input);
  if (doc?.format !== 'gr4-studio.graph' || doc.version !== 1) {
    throw new Error('Expected a version 1 gr4-studio.graph document.');
  }
  doc.metadata.studio ??= { panels: [] };
  const studio = doc.metadata.studio;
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
    const view = type && visualizationsFor(type).find(candidate => candidate.kind === panel.kind);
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
    studio.layout.activePanelId = resolve(studio.layout.activePanelId);
    studio.layout = normalizeStudioLayoutSpec(studio.layout, [...ids]);
  }
  return parseGraphDocument({ ...doc, version: 2 });
}

try {
  const [input, output, extra] = process.argv.slice(2);
  if (!input || !output || extra) throw new Error('Usage: npm run migrate:graph -- old.gr4s new.gr4s');
  const converted = convert(readFileSync(input, 'utf8'));
  writeFileSync(output, JSON.stringify(converted, null, 2) + '\n', { flag: 'wx' });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
