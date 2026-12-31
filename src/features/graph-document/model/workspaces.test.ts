import { expect, it } from 'vitest';
import { workspaceDockedLayout } from '../../workspace/model/layout';
import { withPlacements } from './placement';
import { parseGraphDocument } from './schema';
import { graphDocumentFromEditor } from './fromEditor';
import { editorGraphFromDocument } from './toEditor';
import { buildCurrentSessionGraphSubmission } from '../../runtime-submission/model/current-graph-submission';
import { useEditorStore } from '../../graph-editor/store/editorStore';

const panel = { id: 'p', kind: 'visualization', nodeId: 'a', visualizationId: 'absent/editor',
  bindings: {}, config: { color: 'amber' }, visible: true, previewOnCanvas: false };
const placement = { panelId: 'p', x: 20, y: 60, width: 400, height: 240, hidden: true };
const board = { id: 'first', name: 'First', snap: true, overlap: false, placements: [placement] };
const workspaces = { active: board.id, boards: [board, { ...board, id: 'last', name: 'Last', placements: [] }] };
function read(layout?: unknown) {
  return parseGraphDocument({ format: 'gr4-studio.graph', version: 2,
    metadata: { name: 'Test', studio: { panels: [panel], workspaces: layout,
      layout: { version: 2, root: { kind: 'pane', panelId: 'p' } } } },
    graph: { nodes: [{ id: 'a', blockType: 'demo', parameters: {}, position: { x: 0, y: 0 } }], edges: [] } });
}

it('keeps v2 docked defaults and unresolved instruments without changing native submission', () => {
  const before = read();
  expect(before.metadata.studio?.workspaces).toBeUndefined();
  const after = graphDocumentFromEditor(editorGraphFromDocument(read(workspaces)));
  expect(after.metadata.studio?.workspaces).toEqual(workspaces);
  expect(after.metadata.studio?.panels[0]).toMatchObject(panel);
  expect(after.metadata.studio?.layout).toEqual(before.metadata.studio?.layout);
  expect(buildCurrentSessionGraphSubmission(after)).toEqual(buildCurrentSessionGraphSubmission(before));
});
it('rejects dangling, duplicate, unsafe and non-portable placements', () => {
  for (const placements of [[placement, placement], [{ ...placement, panelId: 'missing' }],
    [{ ...placement, x: -1 }], [{ ...placement, execution: 'x' }]]) {
    expect(() => read({ boards: [{ ...board, placements }] })).toThrow();
  }
  expect(() => read({ ...workspaces, active: 'missing' })).toThrow();
  expect(() => read({ boards: [board, board] })).toThrow();
});
it('prunes placements when an instrument is removed', () => {
  useEditorStore.setState({ workspaces, studioPanels: read().metadata.studio!.panels });
  useEditorStore.getState().setStudioPanels([]);
  expect(useEditorStore.getState().getGraphSnapshot().metadata.workspaces?.boards[0].placements).toEqual([]);
  useEditorStore.getState().clearGraph();
  expect(useEditorStore.getState().workspaces).toBeUndefined();
});

it('reserves hidden rectangles on non-overlapping boards but allows touching edges', () => {
  const doc = read(workspaces);
  doc.metadata.studio!.panels.push({ ...doc.metadata.studio!.panels[0], id: 'other' });
  const second = { ...placement, panelId: 'other', hidden: false };
  doc.metadata.studio!.workspaces!.boards[0].placements.push(second);
  expect(() => parseGraphDocument(doc)).toThrow(/overlap/);
  second.x += placement.width;
  expect(() => parseGraphDocument(doc)).not.toThrow();
});

it('retains docked and floating layouts without changing the submitted graph', () => {
  const dockedLayout = read().metadata.studio!.layout!;
  const boards = [{ ...board, mode: 'docked', dockedLayout }, { ...board, id: 'b', mode: 'floating', dockedLayout }];
  const saved = { version: 2, active: 'first', boards };
  const after = graphDocumentFromEditor(editorGraphFromDocument(read(saved)));
  expect(parseGraphDocument(after).metadata.studio?.workspaces).toEqual(saved);
  expect(buildCurrentSessionGraphSubmission(after)).toEqual(buildCurrentSessionGraphSubmission(read()));
  expect(() => read({ ...saved, active: undefined })).toThrow(/workspace identity/);
  expect(() => read({ boards: [{ ...board, mode: 'unknown' }] })).toThrow();
  expect(() => read({ boards: [{ ...board, placements: [], dockedLayout }] })).toThrow(/distinct saved IDs/);
});

it('keeps hidden docked panes and their proportions when other members leave', () => {
  const placements = ['a', 'b', 'c'].map(panelId => ({ ...placement, panelId }));
  const dockedLayout = workspaceDockedLayout({ ...board, placements }, read().metadata.studio!.layout!);
  if (dockedLayout.root.kind !== 'split') throw Error('expected split');
  dockedLayout.root.sizes = [2, 3, 5];
  const changed = withPlacements({ ...board, placements, dockedLayout }, [placements[2], placements[0]]);
  expect(changed.dockedLayout?.root).toMatchObject({
    children: [{ panelId: 'a' }, { panelId: 'c' }], sizes: [2, 5],
  });
  expect(dockedLayout.root.sizes).toEqual([2, 3, 5]);
});

it('updates both layouts when panels are added or deleted, including inactive boards', () => {
  const dockedLayout = read().metadata.studio!.layout!;
  const panels = read().metadata.studio!.panels;
  const boards = [board, { ...board, id: 'b' }].map(row => ({ ...row, dockedLayout }));
  useEditorStore.setState({ workspaces: { active: board.id, boards }, studioPanels: panels });
  try {
    const extra = { ...panels[0], id: 'extra' };
    useEditorStore.getState().setStudioPanels([...panels, extra]);
    const [first, second] = useEditorStore.getState().workspaces!.boards;
    expect(first.placements.map(p => p.panelId)).toEqual(['p', 'extra']);
    expect(first.dockedLayout?.root).toMatchObject({ children: [{ panelId: 'p' }, { panelId: 'extra' }] });
    expect(second.dockedLayout).toEqual(dockedLayout);
    useEditorStore.getState().setStudioPanels([extra]);
    const updated = useEditorStore.getState().workspaces!;
    expect(updated.boards[0].dockedLayout?.root).toEqual({ kind: 'pane', panelId: 'extra' });
    expect(updated.boards[1].placements).toEqual([]);
    expect(() => parseGraphDocument(graphDocumentFromEditor(useEditorStore.getState().getGraphSnapshot()))).not.toThrow();
  } finally {
    useEditorStore.getState().clearGraph();
  }
});

it('keeps inserted and pasted sinks unplaced even with a legacy auto-show preference', () => {
  const store = useEditorStore.getState;
  const sink = { blockTypeId: 'gr::studio::StudioSeriesSink<float32>', displayName: 'Waveform' };
  const prefs = { ...workspaces, autoShowSinks: true, active: undefined,
    boards: [{ ...board, autoShowSinks: true }, workspaces.boards[1]] };
  store().replaceGraph(editorGraphFromDocument(read(prefs)));
  try {
    store().addNodeFromCatalogItem(sink);
    const first = store().studioPanels[1];
    expect(first.visible).toBe(false);
    expect(store().nodes[1].stream).toBeDefined();
    expect(store().workspaces).toEqual(prefs);
    const saved = parseGraphDocument(graphDocumentFromEditor(store().getGraphSnapshot()));
    expect(saved.metadata.studio?.workspaces).toEqual(prefs);
    store().replaceGraph(editorGraphFromDocument(saved));
    useEditorStore.setState({ workspaces: { ...prefs, active: 'first' } });
    store().copyNodesToClipboard([first.nodeId!]);
    store().pasteClipboard();
    expect(store().studioPanels[2]).toMatchObject({ visible: false, kind: 'series' });
    expect(store().workspaces!.boards[0].placements).toEqual([placement]);
    useEditorStore.setState({ workspaces: { ...prefs, active: 'last' } });
    store().addNodeFromCatalogItem(sink);
    const last = store().studioPanels[3];
    expect(last.visible).toBe(false);
    expect(store().workspaces!.boards[0].placements).toEqual([placement]);
    expect(store().workspaces!.boards[1].placements).toEqual([]);
    expect(store().studioPanels[0]).toMatchObject(panel);
  } finally {
    store().clearGraph();
  }
});
