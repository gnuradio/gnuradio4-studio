import { expect, it } from 'vitest';
import { editorNodeIdentity, type EditorGraphNode } from '../graph-editor/model/types';
import type { StudioDataPanelSpec } from '../graph-document/model/studio-workspace';
import { keepEditor } from './editor-windows';

it('scopes each window to its tab, submitted object and run', () => {
  const identity = Symbol();
  const node = { instanceId: 'source', [editorNodeIdentity]: identity } as EditorGraphNode;
  const editor = { tab: 'a', identity, panel: { nodeId: 'source' } as StudioDataPanelSpec };
  const running = { ...editor, execution: 'one' };
  expect(keepEditor(editor, 'a', [node])).toBe(true);
  expect(keepEditor(editor, 'a', [node], 'one')).toBe(true);
  expect(keepEditor(running, 'a', [node], 'one')).toBe(true);
  expect(keepEditor(running, 'a', [node])).toBe(false);
  expect(keepEditor(running, 'a', [node], 'two')).toBe(false);
  expect(keepEditor(editor, 'a', [])).toBe(false);
  expect(keepEditor(editor, 'b', [node])).toBe(false);
  expect(keepEditor(editor, 'a', [{ ...node, [editorNodeIdentity]: Symbol() }])).toBe(false);
});
