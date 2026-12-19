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
  return count;
}

export function toReactFlowHandleId(portId: string): string {
  const safeToken = Array.from(portId)
    .map((char) => (/^[A-Za-z0-9_-]$/.test(char) ? char : `_${char.codePointAt(0)?.toString(16)}_`))
    .join('');

  return `handle_${safeToken}`;
}

function renderHandlePortId(schemaPort: SchemaPort, index: number): string {
  const template = schemaPort.handleNameTemplate;
  if (template) {
    return template.replace(/\$\{index\}/g, String(index));
  }

  return `${schemaPort.name}#${index}`;
}

function collectionCount(port: SchemaPort, values: Record<string, string>): number | null {
  switch (port.countSource) {
    case 'setting': {
      const key = port.sizeParameter;
      if (!key) return null;
      // Only an omitted binding may use the default. An unresolved expression
      // has an entry with an empty value.
      if (!Object.prototype.hasOwnProperty.call(values, key)) return checkedCount(port.renderPortCount, port);
      return checkedCount(tryParseNonNegativeInteger(values[key]), port);
    }
    case 'snapshot':
      return checkedCount(port.currentPortCount, port);
    default:
      return null;
  }
}

function fixedRenderedPort(schemaPort: SchemaPort): RenderedPort {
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
    typeName: schemaPort.typeName,
    isOptional: schemaPort.isOptional,
    description: schemaPort.description,
  };
}

function collapsedDynamicRenderedPort(schemaPort: SchemaPort): RenderedPort {
  return {
    key: `${schemaPort.direction}:${schemaPort.name}:collapsed`,
    direction: schemaPort.direction,
    displayLabel: `${schemaPort.name}[*]`,
    portId: undefined,
    sourceSchemaName: schemaPort.name,
    cardinalityKind: 'dynamic',
    inference: 'collapsed',
    connectable: false,
    typeName: schemaPort.typeName,
    isOptional: schemaPort.isOptional,
    description: schemaPort.description,
  };
}

function resolveOne(
  port: SchemaPort,
  values: Record<string, string>,
  connected: ReadonlySet<string> | undefined,
): RenderedPort[] {
  if (port.cardinalityKind === 'fixed') return [fixedRenderedPort(port)];

  const count = collectionCount(port, values);
  if (count === null) {
    const placeholder = collapsedDynamicRenderedPort(port);
    placeholder.displayLabel = port.sizeParameter && port.countSource === 'setting'
      ? `${port.name}[*] · check ${port.sizeParameter}`
      : `${port.name}[*] · unknown count`;
    return [placeholder];
  }

  // The cap limits layout work. A saved edge can still address any valid index.
  const visible = Math.min(count, DEFAULT_DYNAMIC_PORT_UI_CAP);
  const indices = new Set(Array.from({ length: visible }, (_, index) => index));
  if (connected && count > visible) {
    const [prefix, suffix = ''] = (port.handleNameTemplate ?? (port.name + '#${index}')).split('${index}');
    for (const id of connected) {
      if (!id.startsWith(prefix) || !id.endsWith(suffix)) continue;
      const index = tryParseNonNegativeInteger(id.slice(prefix.length, id.length - suffix.length));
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
      cardinalityKind: 'dynamic',
      semanticPortCount: count,
      inference: port.countSource === 'snapshot' ? 'snapshot' : 'authoritative',
      connectable: true,
      typeName: port.typeName,
      isOptional: port.isOptional,
      description: port.description,
    };
  });
  if (indices.size < count) {
    rendered.push({
      ...collapsedDynamicRenderedPort(port),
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
