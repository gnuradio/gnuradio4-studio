import type {
  RenderedPort,
  ResolveRenderedPortsInput,
  ResolveRenderedPortsResult,
  SchemaPort,
} from './types';

export const DEFAULT_DYNAMIC_PORT_UI_CAP = 16;

function tryParseNonNegativeInteger(value: string): number | null {
  if (!/^\d+$/.test(value.trim())) {
    return null;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function checkedCount(count: number | null | undefined, port: SchemaPort): number | null {
  if (count == null || !Number.isSafeInteger(count) || count < 0) return null;
  if (port.minPortCount !== undefined && count < port.minPortCount) return null;
  if (port.maxPortCount !== undefined && count > port.maxPortCount) return null;
  if (port.countChoices && !port.countChoices.some(choice => String(choice) === String(count))) return null;
  return count;
}

export function toReactFlowHandleId(portId: string): string {
  // Escape the delimiter itself so a literal "_23_" cannot alias an encoded "#".
  const safeToken = Array.from(portId)
    .map((char) => (/^[A-Za-z0-9-]$/.test(char) ? char : `_${char.codePointAt(0)?.toString(16)}_`))
    .join('');

  return `handle_${safeToken}`;
}

function renderHandlePortId(schemaPort: SchemaPort, index: number): string {
  return `${schemaPort.name}#${index}`;
}

function collectionCount(port: SchemaPort, values: Record<string, string>): number | null {
  switch (port.countSource) {
    case 'setting': {
      const key = port.sizeParameter;
      if (!key || !Object.prototype.hasOwnProperty.call(values, key)) return null;
      return checkedCount(tryParseNonNegativeInteger(values[key]), port);
    }
    case 'snapshot':
      return checkedCount(port.currentPortCount, port);
    default:
      return null;
  }
}

function attributes({ typeName, collectionKind, fixedExtent, portKind, isOptional, isSynchronous, description }: SchemaPort) {
  return { typeName, collectionKind, fixedExtent, portKind, isOptional, isSynchronous, description };
}

function singleRenderedPort(schemaPort: SchemaPort): RenderedPort {
  const portId = schemaPort.name;
  return {
    key: `${schemaPort.direction}:${portId}`,
    direction: schemaPort.direction,
    displayLabel: schemaPort.name,
    portId,
    handleId: toReactFlowHandleId(portId),
    sourceSchemaName: schemaPort.name,
    cardinalityKind: 'fixed',
    inference: 'authoritative',
    connectable: true,
    ...attributes(schemaPort),
  };
}

function collectionPlaceholder(schemaPort: SchemaPort): RenderedPort {
  return {
    key: `${schemaPort.direction}:${schemaPort.name}:collapsed`,
    direction: schemaPort.direction,
    displayLabel: `${schemaPort.name}[*]`,
    portId: undefined,
    sourceSchemaName: schemaPort.name,
    cardinalityKind: schemaPort.cardinalityKind,
    inference: 'collapsed',
    connectable: false,
    ...attributes(schemaPort),
  };
}

function resolveOne(
  port: SchemaPort,
  values: Record<string, string>,
  connected: ReadonlySet<string> | undefined,
): RenderedPort[] {
  if (port.collectionKind === 'unknown') {
    return [{ ...collectionPlaceholder(port), displayLabel: port.name + ' · unknown shape' }];
  }
  const fixedArray = port.collectionKind === 'fixed';
  if (port.cardinalityKind === 'fixed' && !fixedArray) return [singleRenderedPort(port)];

  const count = fixedArray ? port.fixedExtent : collectionCount(port, values);
  if (count == null || !Number.isSafeInteger(count) || count < 0) {
    const placeholder = collectionPlaceholder(port);
    placeholder.displayLabel = port.sizeParameter && port.countSource === 'setting'
      ? `${port.name}[*] · check ${port.sizeParameter}`
      : `${port.name}[*] · unknown count`;
    return [placeholder];
  }

  // The cap limits layout work. A saved edge can still address any valid index.
  const visible = Math.min(count, DEFAULT_DYNAMIC_PORT_UI_CAP);
  const indices = new Set(Array.from({ length: visible }, (_, index) => index));
  if (connected && count > visible) {
    const prefix = port.name + '#';
    for (const id of connected) {
      if (!id.startsWith(prefix)) continue;
      const index = tryParseNonNegativeInteger(id.slice(prefix.length));
      if (index !== null && index < count && renderHandlePortId(port, index) === id) indices.add(index);
    }
  }
  const rendered = [...indices].sort((a, b) => a - b).map((index): RenderedPort => {
    const portId = renderHandlePortId(port, index);
    return {
      key: `${port.direction}:${portId}`,
      direction: port.direction,
      displayLabel: portId,
      portId,
      handleId: toReactFlowHandleId(portId),
      sourceSchemaName: port.name,
      cardinalityKind: port.cardinalityKind,
      semanticPortCount: count,
      inference: !fixedArray && port.countSource === 'snapshot' ? 'snapshot' : 'authoritative',
      connectable: true,
      ...attributes(port),
    };
  });
  if (indices.size < count) {
    rendered.push({
      ...collectionPlaceholder(port),
      semanticPortCount: count,
      displayLabel: `${port.name} (+${count - indices.size} of ${count})`,
    });
  }
  return rendered;
}

export function resolveRenderedPorts({
  schemaPorts,
  parameterValues,
  connectedPortIds,
}: ResolveRenderedPortsInput): ResolveRenderedPortsResult {
  const rendered = schemaPorts.flatMap((port) => resolveOne(port, parameterValues, connectedPortIds?.[port.direction]));
  return {
    inputs: rendered.filter((port) => port.direction === 'input'),
    outputs: rendered.filter((port) => port.direction === 'output'),
  };
}
