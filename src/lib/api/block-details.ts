import { ApiClientError, jsonRequest } from './client';
import {
  blockDetailsDtoSchema,
  blockDetailsResponseSchema,
  type BlockDetailsDto,
  type ParameterMetaDto,
  type PortMetaDto,
} from '../dto/block-details';
import { isReadOnlyRuntimeMutability } from '../utils/parameter-groups';

export type BlockParameterMeta = {
  name: string;
  label: string;
  description?: string;
  defaultValue?: string;
  mutable: boolean;
  readOnly: boolean;
  valueType?: string;
  valueKind: 'scalar' | 'enum';
  enumOptions?: string[];
  enumChoices?: string[];
  enumType?: string;
  isCollectionLike?: boolean;
};

export function isCollectionParameter(parameter: Pick<BlockParameterMeta, 'valueType' | 'isCollectionLike'>): boolean {
  return Boolean(parameter.isCollectionLike || /(?:vector|tensor|collection|array|list)/i.test(parameter.valueType ?? ''));
}

export type BlockPortMeta = {
  name: string;
  direction: 'input' | 'output' | 'unknown';
  cardinalityKind: 'fixed' | 'dynamic';
  schemaVersion?: number;
  collectionKind?: PortMetaDto['collection_kind'];
  fixedExtent?: number;
  portKind?: PortMetaDto['port_kind'];
  isSynchronous?: boolean;
  currentPortCount?: number;
  expectedPortCount?: number;
  minPortCount?: number;
  maxPortCount?: number;
  countSource?: PortMetaDto['count_source'];
  sizeParameter?: string;
  domain?: string;
  valueType?: string;
  isOptional?: boolean;
  optional?: boolean;
  description?: string;
};

export type BlockDetails = {
  blockTypeId: string;
  displayName: string;
  description?: string;
  parameters: BlockParameterMeta[];
  inputPorts: BlockPortMeta[];
  outputPorts: BlockPortMeta[];
};

function toText(value: string | number | boolean | null | undefined): string | undefined {
  return value === undefined || value === null ? undefined : String(value);
}

function normalizeParameter(param: ParameterMetaDto): BlockParameterMeta {
  const readOnly = isReadOnlyRuntimeMutability(param.runtime_mutability);
  const valueType = param.type;
  const isCollectionLike = isCollectionParameter({ valueType });

  return {
    name: param.name,
    label: param.name,
    description: param.summary,
    defaultValue: toText(param.default),
    mutable: !readOnly,
    readOnly,
    valueType,
    valueKind: param.value_kind === 'enum' || Boolean(param.enum_choices?.length) ? 'enum' : 'scalar',
    enumOptions: param.enum_choices ?? param.enum_options,
    enumChoices: param.enum_choices,
    enumType: param.enum_type,
    isCollectionLike,
  };
}

function collectionKind(port: PortMetaDto): BlockPortMeta['collectionKind'] {
  const { schema_version, collection_kind, fixed_extent, cardinality_kind } = port;
  if (cardinality_kind !== 'fixed' && cardinality_kind !== 'dynamic') return 'unknown';
  // Without a declaration the provider can still distinguish a scalar from a collection.
  if (schema_version === undefined && collection_kind === undefined) {
    if (fixed_extent !== undefined) return fixed_extent !== null && cardinality_kind === 'fixed' ? 'fixed' : 'unknown';
    return undefined;
  }
  if (schema_version !== 1 || !port.type || !port.port_kind ||
      port.is_optional === undefined || port.is_synchronous === undefined) return 'unknown';
  if (collection_kind === 'fixed') {
    return cardinality_kind === 'fixed' && fixed_extent != null ? 'fixed' : 'unknown';
  }
  if (fixed_extent !== undefined) return 'unknown';
  if (collection_kind === 'single' && cardinality_kind === 'fixed') return 'single';
  if (collection_kind === 'dynamic' && cardinality_kind === 'dynamic') return 'dynamic';
  return 'unknown';
}

function normalizePort(port: PortMetaDto, direction: 'input' | 'output'): BlockPortMeta {
  // The enclosing list identifies the endpoint. A contradiction must never move it to the other side.
  const shape = port.direction !== undefined && port.direction !== direction ? 'unknown' : collectionKind(port);
  const normalizedCardinality = port.cardinality_kind === 'dynamic' ? 'dynamic' : 'fixed';
  return {
    name: port.name,
    direction,
    cardinalityKind: normalizedCardinality,
    schemaVersion: port.schema_version ?? undefined,
    collectionKind: shape,
    fixedExtent: shape === 'fixed' ? port.fixed_extent ?? undefined : undefined,
    portKind: port.port_kind,
    isSynchronous: port.is_synchronous,
    currentPortCount: port.current_port_count,
    expectedPortCount: port.expected_port_count,
    minPortCount: port.min_port_count,
    maxPortCount: port.max_port_count,
    // The first declaration-only catalog named the owner before adding count_source.
    countSource: port.count_source ?? (port.schema_version === undefined && port.size_parameter &&
      port.current_port_count === undefined && normalizedCardinality === 'dynamic' ? 'setting' : undefined),
    sizeParameter: port.size_parameter,
    valueType: port.type,
    isOptional: port.is_optional,
    description: port.description,
  };
}

export function mapBlockDetailsDto(dto: BlockDetailsDto): BlockDetails {
  return {
    blockTypeId: dto.id,
    displayName: dto.name || dto.id,
    description: dto.summary ?? dto.description,
    parameters: (dto.parameters ?? []).map(normalizeParameter),
    inputPorts: (dto.inputs ?? []).map((port) => normalizePort(port, 'input')),
    outputPorts: (dto.outputs ?? []).map((port) => normalizePort(port, 'output')),
  };
}

export async function getBlockDetails(blockTypeId: string): Promise<BlockDetails> {
  const payload = await jsonRequest<unknown>({
    path: `/blocks/${encodeURIComponent(blockTypeId)}`,
    method: 'GET',
  });

  const parsed = blockDetailsResponseSchema.safeParse(payload);
  if (!parsed.success) {
    const schemaIssue = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; ');

    throw new ApiClientError('Block detail response schema mismatch', 'PARSE', undefined, schemaIssue);
  }

  let body: BlockDetailsDto;
  if ('block' in parsed.data) {
    const nestedBlock = blockDetailsDtoSchema.safeParse(parsed.data.block);
    if (!nestedBlock.success) {
      const nestedIssue = nestedBlock.error.issues
        .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
        .join('; ');

      throw new ApiClientError('Block detail nested payload schema mismatch', 'PARSE', undefined, nestedIssue);
    }

    body = nestedBlock.data;
  } else {
    body = parsed.data;
  }

  return mapBlockDetailsDto(body);
}
