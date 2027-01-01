import { describe, expect, it } from 'vitest';
import { parseGraphDocument } from './schema';
import { editorGraphFromDocument } from './toEditor';
import { graphDocumentFromEditor } from './fromEditor';
import { toGrctrlContentSubmission } from '../../runtime-submission/model/toGrctrlPayload';
import { useEditorStore } from '../../graph-editor/store/editorStore';
import { buildEffectiveRenderedStudioLayout } from '../../workspace/model/layout';
import { resolveVisualization } from '../../workspace/model/visualization-registry';
import type { StudioLayoutSpec } from './studio-workspace';
import type { EditorSnapshot } from '../../graph-tabs/store/graphTabsStore';

const examples = import.meta.glob<string>(['../../../../examples/*.gr4s', '../../../../qualification/*/*.gr4s'], { query: '?raw', import: 'default', eager: true });

const pane = (panelId: string) => ({ kind: 'pane' as const, panelId });
const layout: StudioLayoutSpec = {
  version: 2,
  root: { kind: 'split', direction: 'column', sizes: [2, 1], children: [
    { kind: 'split', direction: 'row', sizes: [3, 1], children: [pane('studio-panel:a'), pane('studio-panel:b')] },
    { kind: 'split', direction: 'row', sizes: [1, 2], children: [pane('studio-panel:c'), pane('studio-panel:d')] },
  ] },
  activePanelId: 'studio-panel:c',
};
const snapshot = (): EditorSnapshot => ({
  metadata: { name: 'arranged', studioVariables: [], studioLayout: layout, studioPanels: ['a', 'b', 'c', 'd'].map(nodeId => ({
    id: 'studio-panel:' + nodeId, nodeId, kind: 'series', visualizationId: 'builtin.series',
    visible: true, previewOnCanvas: false,
  })) },
  nodes: ['a', 'b', 'c', 'd'].map((instanceId) => ({
    instanceId, blockTypeId: 'gr::studio::StudioSeriesSink<float32>', displayName: instanceId,
    position: { x: 0, y: 0 }, parameters: {},
  })),
  edges: [],
});
function reopen(input: unknown) {
  const editor = editorGraphFromDocument(parseGraphDocument(input));
  const panels = editor.metadata.studioPanels ?? [];
  return { editor, panels, layout: buildEffectiveRenderedStudioLayout(editor.metadata.studioLayout, panels) };
}

describe('layout save and reopen', () => {
  it('saves explicit panels with their layout and reopens the complete arrangement', () => {
    const document = graphDocumentFromEditor(snapshot());
    expect(document.metadata.studio?.panels.map((panel) => panel.id)).toEqual([
      'studio-panel:a', 'studio-panel:b', 'studio-panel:c', 'studio-panel:d',
    ]);
    expect(reopen(document).layout).toEqual(layout);
  });

  it('preserves disabled panel definitions in the file so reenabling restores their positions', () => {
    const before = snapshot();
    before.nodes[0].executionMode = 'disabled';
    const document = graphDocumentFromEditor(before);
    expect(document.metadata.studio?.panels).toHaveLength(4);
    const opened = reopen(document);
    opened.editor.nodes[0].executionMode = 'active';
    expect(reopen(graphDocumentFromEditor(opened.editor)).layout).toEqual(layout);
  });

  it('adds a sink without replacing the existing split tree or its proportions', () => {
    const opened = reopen(graphDocumentFromEditor(snapshot()));
    const store = useEditorStore.getState();
    store.replaceGraph(opened.editor);
    store.addNodeFromCatalogItem({ blockTypeId: opened.editor.nodes[0].blockTypeId, displayName: 'e' });
    const document = graphDocumentFromEditor(store.getGraphSnapshot());
    const after = reopen(document);
    expect(document.metadata.studio?.panels).toHaveLength(5);
    expect(after.layout.root).toEqual({
      kind: 'split', direction: 'column', sizes: [4, 1],
      children: [layout.root, pane(document.metadata.studio!.panels[4].id)],
    });
    expect(reopen(graphDocumentFromEditor(after.editor)).layout).toEqual(after.layout);
  });

  it('does not change the layout when an ordinary DSP block is added', () => {
    const opened = reopen(graphDocumentFromEditor(snapshot()));
    opened.editor.nodes.push({ ...opened.editor.nodes[0], instanceId: 'add', blockTypeId: 'gr::blocks::math::Add<float32>' });
    expect(reopen(graphDocumentFromEditor(opened.editor)).layout).toEqual(layout);
  });

  it('retains the saved FM receiver views and keeps its native graph unchanged', () => {
    const raw = JSON.parse(examples['../../../../examples/fm_radio_mono.gr4s']);
    const opened = reopen(raw);
    const saved = graphDocumentFromEditor(opened.editor);
    expect(saved.graph.nodes.filter(node => node.stream)).toHaveLength(6);
    expect(opened.panels.filter(panel => panel.kind !== 'control')).toHaveLength(6);
    expect(toGrctrlContentSubmission(saved).content).toBe(toGrctrlContentSubmission(raw).content);
    expect(reopen(saved).panels).toEqual(opened.panels);
    expect(reopen(saved).layout).toEqual(opened.layout);
  });

  it.each(Object.entries(examples))('loads and round-trips %s with stable YAML', (_filename, contents) => {
    const raw = JSON.parse(contents);
    const opened = reopen(raw);
    const saved = graphDocumentFromEditor(opened.editor);
    expect(saved.version).toBe(2);
    expect(toGrctrlContentSubmission(saved).content).toBe(toGrctrlContentSubmission(raw).content);
    for (const panel of opened.panels) {
      if (panel.kind === 'control' || panel.bindingId) continue;
      const node = saved.graph.nodes.find(node => node.id === panel.nodeId);
      expect(resolveVisualization(node?.blockType ?? '', panel), panel.id).toBeDefined();
    }
    const reopened = reopen(saved);
    expect(reopened.panels).toEqual(opened.panels);
    expect(reopened.layout).toEqual(opened.layout);
    expect(graphDocumentFromEditor(reopened.editor)).toEqual(saved);
  });
});
