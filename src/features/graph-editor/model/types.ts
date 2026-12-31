import type { RenderedPort } from '../../ports/model/types';
import type { ParameterRow } from './presentation';
import type { BlockMetadata, NodeExecutionMode, NodeRotation } from '../../graph-document/model/types';

export type GraphPoint = {
  x: number;
  y: number;
};

export type EditorNodeParameterDraft = {
  value: string;
  bindingKind: 'literal' | 'expression';
  // Keep the authored scalar type when the text field has not been edited.
  sourceLiteral?: string | number | boolean | null;
};

export type EditorNodeParameterDrafts = Record<string, EditorNodeParameterDraft>;

export type EditorCatalogBlock = {
  blockTypeId: string;
  displayName: string;
  category?: string;
  description?: string;
};

// In-memory identity survives editor updates and tab switches while instance IDs can change.
export const editorNodeIdentity = Symbol('editorNodeIdentity');

export type EditorGraphNode = {
  [editorNodeIdentity]?: symbol;
  stream?: import('../runtime/producer-contracts').ProducerStream;
  instanceId: string;
  blockTypeId: string;
  displayName: string;
  category?: string;
  executionMode?: NodeExecutionMode;
  rotation?: NodeRotation;
  parameters: EditorNodeParameterDrafts;
  meta_information?: BlockMetadata;
  position: GraphPoint;
};

export type EditorGraphEdge = {
  id: string;
  sourceInstanceId: string;
  targetInstanceId: string;
  sourcePort?: string;
  targetPort?: string;
};

export type FlowNodeData = {
  instanceId: string;
  blockTypeId: string;
  displayName: string;
  shortDisplayName: string;
  missingFromCatalog: boolean;
  category?: string;
  parameterValues: Record<string, string>;
  parameterRows: ParameterRow[];
  parameterOverflowCount: number;
  executionMode: NodeExecutionMode;
  rotation: NodeRotation;
  renderedInputPorts: RenderedPort[];
  renderedOutputPorts: RenderedPort[];
  isVirtualRouting: boolean;
  isNote: boolean;
  supportsRuntimeVisualization: boolean;
  isRuntimeVisualizationOpen: boolean;
  onOpenRuntimeVisualization?: (instanceId: string) => void;
  onCloseRuntimeVisualization?: () => void;
};
