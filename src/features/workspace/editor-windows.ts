import type { StudioDataPanelSpec } from '../graph-document/model/studio-workspace';
import { editorNodeIdentity, type EditorGraphNode } from '../graph-editor/model/types';
export type BlockEditor = { tab: string; identity: symbol; panel: StudioDataPanelSpec };
export function keepEditor(editor: BlockEditor & { execution?: string }, tab: string | null,
  nodes: EditorGraphNode[], execution?: string) {
  return editor.tab === tab && (!editor.execution || editor.execution === execution) &&
    nodes.some(n => n.instanceId === editor.panel.nodeId && n[editorNodeIdentity] === editor.identity);
}
