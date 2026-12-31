import { expect, it } from 'vitest';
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
