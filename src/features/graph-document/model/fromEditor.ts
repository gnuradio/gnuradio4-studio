import type { EditorGraphNode } from '../../graph-editor/model/types';
import type { EditorSnapshot } from '../../graph-tabs/store/graphTabsStore';
import type { GraphDocument, GraphParameterValue } from './types';
import { GRAPH_DOCUMENT_FORMAT, GRAPH_DOCUMENT_VERSION } from './types';
import type { ExpressionBinding, JsonPrimitive } from '../../variables/model/types';

export function coerceLiteralValue(value: string): JsonPrimitive {
  const trimmed = value.trim();
  if (trimmed === 'null') {
    return null;
  }
  if (trimmed === 'true') {
    return true;
  }
  if (trimmed === 'false') {
    return false;
  }
  return value;
}

function toGraphParameterValue(value: EditorGraphNode['parameters'][string]): ExpressionBinding {
  if (value.bindingKind === 'expression') {
    return { kind: 'expression', expr: value.value };
  }
  const original = value.literalValue;
  return {
    kind: 'literal',
    value: original !== undefined && String(original) === value.value ? original : coerceLiteralValue(value.value),
  };
}

export function graphDocumentFromEditor(snapshot: EditorSnapshot): GraphDocument {
  const { studioPanels, studioVariables, studioLayout } = snapshot.metadata;
  const studioPlotPalettes = snapshot.metadata.studioPlotPalettes;

  return {
    format: GRAPH_DOCUMENT_FORMAT,
    version: GRAPH_DOCUMENT_VERSION,
    metadata: {
      name: snapshot.metadata.name,
      description: snapshot.metadata.description,
      schedulerId: snapshot.metadata.schedulerId,
      application: snapshot.metadata.application,
      studio: {
        panels: studioPanels,
        workspaces: snapshot.metadata.workspaces,
        variables: studioVariables,
        layout: studioLayout,
        plotPalettes: studioPlotPalettes,
      },
    },
    graph: {
      nodes: snapshot.nodes.map((node) => ({
        id: node.instanceId,
        blockType: node.blockTypeId,
        stream: node.stream,
        title: node.displayName,
        executionMode: node.executionMode ?? 'active',
        rotation: node.rotation ?? 0,
        position: {
          x: node.position.x,
          y: node.position.y,
        },
        ...(node.meta_information === undefined ? {} : { meta_information: node.meta_information }),
        parameters: Object.entries(node.parameters).reduce(
          (acc, [key, value]) => {
            acc[key] = toGraphParameterValue(value);
            return acc;
          },
          {} as Record<string, GraphParameterValue>,
        ),
      })),
      edges: snapshot.edges.map((edge) => ({
        id: edge.id,
        source: {
          nodeId: edge.sourceInstanceId,
          portId: edge.sourcePort,
        },
        target: {
          nodeId: edge.targetInstanceId,
          portId: edge.targetPort,
        },
      })),
    },
  };
}
