import type { BlockPortMeta } from '../../../lib/api/block-details';

export type PortDirection = 'input' | 'output';

export type SchemaPort = {
  name: string;
  direction: PortDirection;
  typeName?: string;
  isOptional?: boolean;
  description?: string;
  cardinalityKind: 'fixed' | 'dynamic';
  currentPortCount?: number;
  renderPortCount?: number;
  minPortCount?: number;
  maxPortCount?: number;
  countSource?: BlockPortMeta['countSource'];
  sizeParameter?: string;
  handleNameTemplate?: string;
};

export type RenderedPortInference = 'authoritative' | 'pending' | 'snapshot' | 'collapsed' | 'invalid';

export type RenderedPort = {
  key: string;
  direction: PortDirection;
  displayLabel: string;
  portId?: string;
  handleId?: string;
  sourceSchemaName: string;
  cardinalityKind: 'fixed' | 'dynamic';
  inference: RenderedPortInference;
  connectable: boolean;
  semanticPortCount?: number;
  typeName?: string;
  isOptional?: boolean;
  description?: string;
};

export type ResolveRenderedPortsInput = {
  schemaPorts: SchemaPort[];
  parameterValues: Record<string, string>;
  connectedPortIds?: Partial<Record<PortDirection, ReadonlySet<string>>>;
};

export type ResolveRenderedPortsResult = {
  inputs: RenderedPort[];
  outputs: RenderedPort[];
};
