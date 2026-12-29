import type { BlockPortMeta } from '../../../lib/api/block-details';

export type PortDirection = 'input' | 'output';

type PortAttributes = Pick<BlockPortMeta, 'collectionKind' | 'fixedExtent' | 'portKind' | 'isSynchronous' | 'isOptional' | 'description'> & {
  typeName?: string;
};

export type SchemaPort = PortAttributes & {
  name: string;
  direction: PortDirection;
  cardinalityKind: 'fixed' | 'dynamic';
  currentPortCount?: number;
  expectedPortCount?: number;
  countChoices?: (string | number | boolean)[];
  minPortCount?: number;
  maxPortCount?: number;
  countSource?: BlockPortMeta['countSource'];
  sizeParameter?: string;
};

export type RenderedPortInference = 'authoritative' | 'pending' | 'snapshot' | 'collapsed' | 'invalid';

export type RenderedPort = PortAttributes & {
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
