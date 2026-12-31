import type { EditorNodeParameterDrafts } from '../../graph-editor/model/types';
import type { EditorSnapshot } from '../../graph-tabs/store/graphTabsStore';
import type { GraphDocument } from './types';

export function editorGraphFromDocument(document: GraphDocument): EditorSnapshot {
  return {
    metadata: {
      name: document.metadata.name,
      description: document.metadata.description,
      schedulerId: document.metadata.schedulerId,
      studioPanels: document.metadata.studio?.panels ?? [],
      studioVariables: document.metadata.studio?.variables ?? [],
      workspaces: document.metadata.studio?.workspaces,
      studioLayout: document.metadata.studio?.layout,
      studioPlotPalettes: document.metadata.studio?.plotPalettes,
      application: document.metadata.application,
    },
    nodes: document.graph.nodes.map((node) => {
      const blockTypeId = node.blockType;
      return {
        instanceId: node.id,
        stream: node.stream,
        blockTypeId,
        displayName: node.title ?? blockTypeId,
        category: undefined,
        executionMode: node.executionMode ?? 'active',
        rotation: node.rotation ?? 0,
        position: {
          x: node.position.x,
          y: node.position.y,
        },
        ...(node.meta_information === undefined ? {} : { meta_information: node.meta_information }),
        parameters: Object.entries(node.parameters).reduce(
          (acc, [name, value]) => {
            acc[name] =
              value.kind === 'expression'
                ? { value: value.expr, bindingKind: 'expression' }
                : { value: String(value.value), bindingKind: 'literal', literalValue: value.value };
            return acc;
          },
          {} as EditorNodeParameterDrafts,
        ),
      };
    }),
    edges: document.graph.edges.map((edge) => ({
      id: edge.id,
      sourceInstanceId: edge.source.nodeId,
      targetInstanceId: edge.target.nodeId,
      sourcePort: edge.source.portId,
      targetPort: edge.target.portId,
    })),
  };
}
