import type { EditorGraphEdge, EditorGraphNode } from '../../graph-editor/model/types';
import { normalizeVirtualRoutingBlockType } from '../../graph-editor/model/virtual-routing';
import type { ApplicationSpec, StudioLayoutSpec, StudioPanelSpec, StudioPlotPaletteSpec, StudioVariable } from './studio-workspace';
import type { GraphDocument } from './types';
import { coerceLiteralValue } from './fromEditor';

type EditorGraphReplacement = {
    metadata: {
      name: string;
      description?: string;
      schedulerId?: string;
      studioPanels?: StudioPanelSpec[];
      studioVariables?: StudioVariable[];
      studioLayout?: StudioLayoutSpec;
      studioPlotPalettes?: StudioPlotPaletteSpec[];
      application?: ApplicationSpec;
  };
  nodes: EditorGraphNode[];
  edges: EditorGraphEdge[];
};

export function editorGraphFromDocument(document: GraphDocument): EditorGraphReplacement {
  return {
    metadata: {
      name: document.metadata.name,
      description: document.metadata.description,
      schedulerId: document.metadata.schedulerId,
      studioPanels: document.metadata.studio?.panels,
      studioVariables: document.metadata.studio?.variables,
      studioLayout: document.metadata.studio?.layout,
      studioPlotPalettes: document.metadata.studio?.plotPalettes,
      application: document.metadata.application,
    },
    nodes: document.graph.nodes.map((node) => {
      const blockTypeId = normalizeVirtualRoutingBlockType(node.blockType);
      return {
        instanceId: node.id,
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
            if (value.kind === 'expression') {
              acc[name] = { value: value.expr, bindingKind: 'expression' };
            } else {
              const text = String(value.value);
              acc[name] = { value: text, bindingKind: 'literal' };
              // The editor stores text. Remember literals that would otherwise
              // change type on an offline save (e.g. a number or the text "false").
              if (coerceLiteralValue(text) !== value.value) {
                acc[name].sourceLiteral = value.value;
              }
            }
            return acc;
          },
          {} as EditorGraphNode['parameters'],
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
