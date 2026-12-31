import type { GraphDocument, GraphDocumentEdge, GraphDocumentNode, GraphParameterValue, MetadataValue } from '../../graph-document/model/types';
import type { BlockDetails, BlockParameterMeta } from '../../../lib/api/block-details';
import type { GrcExport } from './types';
import { editorGraphFromDocument } from '../../graph-document/model/toEditor';
import { isLinearBypassableBlock } from '../../graph-editor/model/node-execution';
import { resolveGraphPorts } from '../../ports/model/resolveGraphPorts';
import { resolveGraphVariables, type ResolvedGraphVariables } from '../../variables/model/resolveGraphVariables';
import type { JsonPrimitive } from '../../variables/model/types';
import { createEdgeId } from '../../graph-editor/model/nodeFactory';
import { hidesProducerParameter, producerKind, supportedContracts, waterfallColumns } from '../../graph-editor/runtime/producer-contracts';
import { MAX_FRAME_BYTES, MAX_FRAME_MIB } from '../../runtime-session/model/snapshot-limits';
import {
  isVirtualRoutingBlockType,
  isVirtualSinkBlockType,
  isVirtualSourceBlockType,
  isNoteBlockType,
} from '../../graph-editor/model/virtual-routing';

function stableHash(input: string): string {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

const yamlStringEscapes: Record<string, string> = {
  '"': '\\"',
  '\\': '\\\\',
  '\b': '\\b',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
};

function encodeYamlString(value: string): string {
  // GR4 accepts literal UTF-8 and hex byte escapes for other ASCII controls.
  const escaped = value.replace(/["\\\x00-\x1f\x7f]/g, (character) =>
    yamlStringEscapes[character] ?? `\\x${character.charCodeAt(0).toString(16).padStart(2, '0')}`,
  );
  return `"${escaped}"`;
}

function encodeMetadata(value: MetadataValue): string {
  if (typeof value === 'string') return encodeYamlString(value);
  if (Array.isArray(value)) return `[${value.map(encodeMetadata).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value).map(([key, entry]) => `${encodeYamlString(key)}: ${encodeMetadata(entry)}`).join(', ')}}`;
  }
  return String(value);
}

function sanitizeScalar(value: JsonPrimitive): string {
  if (value === null || value === undefined) {
    return '""';
  }

  const raw = typeof value === 'string' ? value : String(value);
  const trimmed = raw.trim();
  if (!trimmed) {
    return '""';
  }

  // YAML reads a leading & as an anchor, * as an alias, ! as a tag and a lone ? as the start of a map key.
  // A type tag such as !!float32 is sent as typed.
  const unsafeYaml = /[:#\n\r]|^(?:[&*]|!(?!!)|\?(?:\s|$))/.test(trimmed);
  if (unsafeYaml) {
    return encodeYamlString(trimmed);
  }

  return trimmed;
}

const NUMERIC_SCALAR_PATTERN = /^-?(?:(?:\d+\.?\d*)|(?:\.\d+))(?:[eE][+-]?\d+)?$/;

function shouldRenderAsFloatScalar(parameterMeta: BlockParameterMeta | undefined): boolean {
  const normalized = parameterMeta?.valueType?.trim().toLowerCase() ?? '';
  if (!normalized || normalized.includes('vector') || normalized.includes('tensor')) {
    return false;
  }

  return normalized === 'float' || normalized === 'double' || normalized === 'float32' || normalized === 'float64';
}

function renderFloatScalar(rawValue: JsonPrimitive | undefined): string | undefined {
  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue)) {
      return undefined;
    }
    const text = String(rawValue);
    return /[.eE]/.test(text) ? text : `${text}.0`;
  }

  if (typeof rawValue !== 'string') {
    return undefined;
  }

  const trimmed = rawValue.trim();
  if (!NUMERIC_SCALAR_PATTERN.test(trimmed)) {
    return undefined;
  }

  return /[.eE]/.test(trimmed) ? trimmed : `${trimmed}.0`;
}

function yamlTagForParameter(parameterMeta: BlockParameterMeta | undefined): string | undefined {
  const declared = parameterMeta?.declaredType?.split('[')[0];
  const normalized = (declared?.endsWith('_vector') ? declared : parameterMeta?.valueType)?.trim().toLowerCase() ?? '';
  if (!normalized) {
    return undefined;
  }

  if (
    normalized === 'float64_vector' ||
    normalized === 'double_vector' ||
    normalized === 'vector<double>' ||
    normalized === 'std::vector<double>'
  ) {
    return '!!float64';
  }

  if (
    normalized === 'float32_vector' ||
    normalized === 'vector<float>' ||
    normalized === 'std::vector<float>'
  ) {
    return '!!float32';
  }

  if (
    normalized === 'complex_float64_vector' ||
    normalized === 'complex64_vector' ||
    normalized === 'vector<complex<float64>>' ||
    normalized === 'std::vector<std::complex<double>>'
  ) {
    return '!!complex64';
  }

  if (
    normalized === 'complex_float32_vector' ||
    normalized === 'complex32_vector' ||
    normalized === 'vector<complex<float32>>' ||
    normalized === 'std::vector<std::complex<float>>'
  ) {
    return '!!complex32';
  }

  if (/^u?int(8|16|32|64)_vector$/.test(normalized)) return '!!' + normalized.split('_')[0];
  if (normalized === 'str_vector') return '!!str';
  if (normalized === 'int_vector') {
    return '!!int64';
  }

  if (normalized === 'bool_vector') {
    return '!!bool';
  }

  if (normalized === 'string_vector') {
    return '!!str';
  }

  return undefined;
}

function shouldApplySequenceTag(trimmed: string): boolean {
  if (!trimmed || trimmed.startsWith('!!')) {
    return false;
  }
  return trimmed.startsWith('[') || trimmed.startsWith('- ');
}

function complexLiteral(value: unknown): string {
  if (!value || typeof value !== 'object' || !('real' in value) || !('imag' in value) ||
      !Number.isFinite(value.real) || !Number.isFinite(value.imag)) {
    throw new Error('A complex setting needs finite real and imaginary parts.');
  }
  return `(${value.real}, ${value.imag})`;
}

function renderParameterValue(
  rawValue: JsonPrimitive | undefined,
  parameterMeta?: BlockParameterMeta,
): string {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : String(rawValue ?? '').trim();
  const yamlTag = yamlTagForParameter(parameterMeta);
  const declared = parameterMeta?.declaredType;
  if (declared === 'str' || parameterMeta?.valueType === 'string') {
    return encodeYamlString(String(rawValue ?? ''));
  }
  if (declared === 'int64' || declared === 'uint64') {
    if (typeof rawValue === 'number' && !Number.isSafeInteger(rawValue)) {
      throw new Error('Enter a 64-bit integer as exact decimal text.');
    }
    if (/^[+-]?\d+$/.test(trimmed)) {
      return `!!${declared} ${trimmed.replace(/^\+/, '')}`;
    }
  }
  if (trimmed.startsWith('{')) {
    if (declared === 'map') return JSON.stringify(JSON.parse(trimmed));
    if (declared === 'complex32' || declared === 'complex64') {
      return `!!${declared} ${complexLiteral(JSON.parse(trimmed))}`;
    }
  }
  // Core parses the comma inside a complex pair as a separator in flow sequences.
  if ((yamlTag === '!!complex32' || yamlTag === '!!complex64') && /^\[\s*\{/.test(trimmed)) {
    const values: unknown[] = JSON.parse(trimmed);
    return [yamlTag, ...values.map(item => '  - ' + complexLiteral(item))].join('\n');
  }
  if (yamlTag && shouldApplySequenceTag(trimmed)) {
    return `${yamlTag} ${trimmed}`;
  }

  if (shouldRenderAsFloatScalar(parameterMeta)) {
    return renderFloatScalar(rawValue) ?? sanitizeScalar(trimmed);
  }

  return sanitizeScalar(trimmed);
}

type ToGrctrlContentSubmissionOptions = {
  blockDetailsByType?: ReadonlyMap<string, BlockDetails>;
};

function getLiteralStringParameter(node: GraphDocumentNode, name: string): string {
  const parameter = node.parameters[name];
  const value = parameter?.kind === 'literal' ? parameter.value : undefined;
  return typeof value === 'string' ? value.trim() : '';
}

function expandVirtualRoutes(params: {
  nodes: GraphDocumentNode[];
  edges: GraphDocumentEdge[];
}): {
  nodes: GraphDocumentNode[];
  edges: GraphDocumentEdge[];
} {
  const virtualNodes = params.nodes.filter((node) => isVirtualRoutingBlockType(node.blockType));
  if (virtualNodes.length === 0) {
    return params;
  }

  const virtualNodeIds = new Set(virtualNodes.map((node) => node.id));
  const virtualSinkByStreamId = new Map<string, GraphDocumentNode>();
  const virtualSourcesByStreamId = new Map<string, GraphDocumentNode[]>();

  virtualNodes.forEach((node) => {
    const streamId = getLiteralStringParameter(node, 'stream_id');
    if (!streamId) {
      throw new Error(`Virtual routing block "${node.id}" requires a literal stream_id parameter.`);
    }

    if (isVirtualSinkBlockType(node.blockType)) {
      const existing = virtualSinkByStreamId.get(streamId);
      if (existing) {
        throw new Error(
          `Virtual route "${streamId}" has multiple sinks: "${existing.id}" and "${node.id}".`,
        );
      }
      virtualSinkByStreamId.set(streamId, node);
      return;
    }

    if (isVirtualSourceBlockType(node.blockType)) {
      const sources = virtualSourcesByStreamId.get(streamId) ?? [];
      sources.push(node);
      virtualSourcesByStreamId.set(streamId, sources);
    }
  });

  const nextEdges = params.edges.filter(
    (edge) => !virtualNodeIds.has(edge.source.nodeId) && !virtualNodeIds.has(edge.target.nodeId),
  );
  const existingEdgeIds = new Set(nextEdges.map((edge) => edge.id));

  for (const [streamId, sources] of virtualSourcesByStreamId.entries()) {
    const sink = virtualSinkByStreamId.get(streamId);
    if (!sink) {
      throw new Error(`Virtual source route "${streamId}" has no matching virtual sink.`);
    }

    const incoming = params.edges.filter((edge) => edge.target.nodeId === sink.id);
    const outgoing = sources.flatMap((source) =>
      params.edges.filter((edge) => edge.source.nodeId === source.id),
    );

    incoming.forEach((inputEdge) => {
      outgoing.forEach((outputEdge) => {
        const nextEdgeId = createEdgeId(
          inputEdge.source.nodeId,
          outputEdge.target.nodeId,
          inputEdge.source.portId,
          outputEdge.target.portId,
        );
        if (existingEdgeIds.has(nextEdgeId)) {
          return;
        }

        existingEdgeIds.add(nextEdgeId);
        nextEdges.push({
          id: nextEdgeId,
          source: {
            nodeId: inputEdge.source.nodeId,
            portId: inputEdge.source.portId,
          },
          target: {
            nodeId: outputEdge.target.nodeId,
            portId: outputEdge.target.portId,
          },
        });
      });
    });
  }

  return {
    nodes: params.nodes.filter((node) => !virtualNodeIds.has(node.id)),
    edges: nextEdges,
  };
}

function buildRuntimeGraph(
  document: GraphDocument,
  resolved: ResolvedGraphVariables,
  blockDetailsByType?: ReadonlyMap<string, BlockDetails>,
): {
  nodes: GraphDocumentNode[];
  edges: GraphDocumentEdge[];
} {
  const omittedEditorNodeIds = new Set(
    document.graph.nodes.filter((node) => isNoteBlockType(node.blockType)).map((node) => node.id),
  );
  const disabledNodeIds = new Set(
    document.graph.nodes
      .filter((node) => (node.executionMode ?? 'active') === 'disabled')
      .map((node) => node.id),
  );
  const bypassedNodeIds = new Set(
    document.graph.nodes
      .filter(
        (node) =>
          (node.executionMode ?? 'active') === 'bypassed' &&
          !disabledNodeIds.has(node.id) &&
          !omittedEditorNodeIds.has(node.id),
      )
      .map((node) => node.id),
  );

  const nodes = document.graph.nodes.filter(
    (node) =>
      !disabledNodeIds.has(node.id) &&
      !omittedEditorNodeIds.has(node.id) &&
      (node.executionMode ?? 'active') !== 'bypassed',
  );
  let edges = document.graph.edges.filter(
    (edge) =>
      !disabledNodeIds.has(edge.source.nodeId) &&
      !disabledNodeIds.has(edge.target.nodeId) &&
      !omittedEditorNodeIds.has(edge.source.nodeId) &&
      !omittedEditorNodeIds.has(edge.target.nodeId),
  );

  if (bypassedNodeIds.size > 0) {
    // Saved bypasses may predate the current declarations or a change to a count expression.
    // Check every bypass before rewriting any wires, including chains of bypassed blocks.
    const editor = editorGraphFromDocument(document);
    const portsByNode = resolveGraphPorts(
      editor.nodes.filter(node => bypassedNodeIds.has(node.instanceId)),
      editor.edges, blockDetailsByType ?? new Map(), resolved.parametersByNodeId,
    );
    for (const nodeId of bypassedNodeIds) {
      const ports = portsByNode.get(nodeId);
      if (!ports || !isLinearBypassableBlock(ports)) {
        throw new Error(`Cannot bypass "${nodeId}". Resolve exactly one input and one output or enable the block.`);
      }
      const incoming = edges.filter(edge => edge.target.nodeId === nodeId);
      const outgoing = edges.filter(edge => edge.source.nodeId === nodeId);
      if (incoming.length > 1 || incoming.some(edge => (edge.target.portId ?? 'in') !== ports.inputs[0].portId) ||
          outgoing.some(edge => (edge.source.portId ?? 'out') !== ports.outputs[0].portId)) {
        throw new Error(`Cannot bypass "${nodeId}". Check the saved input and output connections.`);
      }
    }
  }

  const existingEdgeIds = new Set(edges.map((edge) => edge.id));
  for (const nodeId of bypassedNodeIds) {
    const input = edges.find(edge => edge.target.nodeId === nodeId);
    const outgoing = edges.filter(edge => edge.source.nodeId === nodeId);
    edges = edges.filter(edge => edge.source.nodeId !== nodeId && edge.target.nodeId !== nodeId);
    if (!input) continue;
    if (input.source.nodeId === nodeId) {
      throw new Error(`Cannot bypass "${nodeId}". Enable a block in the bypass cycle.`);
    }

    // One output can feed several destinations. All must share the same upstream endpoint.
    const { source } = input;
    for (const { target } of outgoing) {
      const id = createEdgeId(source.nodeId, target.nodeId, source.portId, target.portId);
      if (existingEdgeIds.has(id)) continue;
      existingEdgeIds.add(id);
      edges.push({ id, source, target });
    }
  }

  return expandVirtualRoutes({ nodes, edges });
}

function shouldOmitParameterForBlock(blockTypeId: string, name: string, rawValue: JsonPrimitive | undefined,
  parameterMeta?: BlockParameterMeta): boolean {
  if (hidesProducerParameter(blockTypeId, name)) {
    return true;
  }

  if (
    (producerKind(blockTypeId) === 'series' ||
      producerKind(blockTypeId) === 'spectrum') &&
    (name === 'x_min' || name === 'x_max')
  ) {
    return true;
  }

  if (rawValue == null) return true;
  if (parameterMeta?.declaredType === 'str' || parameterMeta?.valueType === 'string') return false;
  return typeof rawValue === 'string' && rawValue.trim().length === 0;
}

function indent(lines: string[], spaces = 2): string[] {
  const prefix = ' '.repeat(spaces);
  return lines.map((line) => `${prefix}${line}`);
}

function validateBinaryWaterfall(incremental: boolean, node: GraphDocumentNode, value: (name: string) => JsonPrimitive | undefined) {
  // Defaults from StudioWaterfallSink when neither the graph nor reflection supplies a value.
  const setting = (name: string, fallback: number) => {
    const raw = value(name);
    return raw == null || (typeof raw === 'string' && !raw.trim()) ? fallback : Number(raw);
  };
  const fftSize = Math.max(1, setting('fft_size', 1024));
  const duration = Math.max(0, Math.fround(setting('time_span', 5)));
  const rate = Math.fround(setting('sample_rate', 48000));
  if (!Number.isSafeInteger(fftSize) || !Number.isFinite(rate) || !Number.isFinite(duration)) {
    throw Error(`Binary waterfall ${node.id} requires a whole fft_size and finite sample_rate and time_span values.`);
  }
  // The block multiplies two float32 settings before rounding up to whole FFT frames.
  const samples = Math.fround(duration * (rate > 0 ? rate : 1));
  const rows = Math.max(1, Math.ceil(samples / fftSize));
  const columns = waterfallColumns(node.blockType, fftSize);
  if (incremental && (rate <= 0 || duration <= 0 || setting('fft_size', 1024) <= 0)) {
    throw Error('Incremental waterfall requires positive sample_rate, time_span and fft_size.');
  }
  const header = incremental ? 80 : 48;
  const maxCells = (MAX_FRAME_BYTES - header) / Float32Array.BYTES_PER_ELEMENT;
  const maxRows = Math.min(incremental ? 65536 : Infinity, Math.floor(maxCells / columns));
  if (rows > maxRows) {
    const advice = maxRows === 0 ? 'One row is too wide. Reduce fft_size.' :
      `At most ${maxRows} rows fit. Shorten time_span or decimate the input upstream.`;
    throw Error(`Binary waterfall ${node.id} exceeds the ${MAX_FRAME_MIB} MiB limit (${rows} rows × ${columns} bins plus a ${header}-byte header). ` +
      advice);
  }
}

function serializeGraphDocumentToInlineGrc(
  document: GraphDocument,
  runtimeGraph: ReturnType<typeof buildRuntimeGraph>,
  resolved: ResolvedGraphVariables,
  options?: ToGrctrlContentSubmissionOptions,
): string {
  const nodes = [...runtimeGraph.nodes].sort((left, right) => left.id.localeCompare(right.id));
  const edges = [...runtimeGraph.edges].sort((left, right) => left.id.localeCompare(right.id));
  const blockDetailsByType = options?.blockDetailsByType;

  const lines: string[] = [];
  lines.push(`# gr4-studio inline grc`);
  lines.push(`metadata:`);
  lines.push(...indent([`name: ${sanitizeScalar(document.metadata.name)}`]));
  lines.push(...indent([`description: ${encodeYamlString(document.metadata.description ?? '')}`]));
  lines.push(`blocks:`);

  if (nodes.length === 0) {
    lines.push(...indent(['[]']));
  } else {
    nodes.forEach((node) => {
      lines.push(...indent([`- id: ${sanitizeScalar(node.blockType)}`]));
      if (node.meta_information !== undefined) {
        lines.push(...indent([`  meta_information: ${encodeMetadata(node.meta_information)}`]));
      }
      lines.push(...indent([`  parameters:`]));
      lines.push(...indent([`    name: ${encodeYamlString(node.id)}`]));

      const parameterEntries = new Map<string, GraphParameterValue>();
      Object.entries(node.parameters)
        .sort(([left], [right]) => left.localeCompare(right))
        .forEach(([name, parameter]) => {
          parameterEntries.set(name, parameter);
        });

      const blockDetails = blockDetailsByType?.get(node.blockType);
      if (blockDetails) {
        blockDetails.parameters.forEach((parameter) => {
          if (parameter.readOnly || !parameter.mutable || parameter.name === 'name' || parameterEntries.has(parameter.name)) {
            return;
          }
          if (parameter.defaultValue === undefined) {
            return;
          }
          parameterEntries.set(parameter.name, {
            kind: 'literal',
            value: parameter.defaultValue,
          });
        });
      }

      const parameterValue = (name: string) => {
        const resolvedParameter = resolved.parametersByNodeId[node.id]?.[name];
        const parameter = parameterEntries.get(name);
        if (resolvedParameter?.state === 'resolved') return resolvedParameter.value;
        return parameter?.kind === 'literal' ? parameter.value : undefined;
      };
      const { stream } = node;
      const studioProducer = producerKind(node.blockType);
      if (!stream && studioProducer) {
        throw new Error(`No saved stream declaration for ${node.id}. Select a stream contract in Layout Editor.`);
      }
      if (stream) {
        const explicitFormat = node.parameters.payload_format;
        const draft = parameterEntries.get('transport');
        const transport = resolved.parametersByNodeId[node.id]?.transport?.value ??
          (draft?.kind === 'literal' ? draft.value : undefined);
        const selected = stream.contracts.find(contract => contract.transport === transport);
        if (!selected) {
          throw new Error(`No saved stream contract for ${node.id} with transport ${transport ?? 'unset'}.`);
        }
        const format = selected.payloadFormat;
        if (studioProducer && !supportedContracts(studioProducer).some(contract =>
          contract.transport === selected.transport && contract.wire === selected.wire && contract.payloadFormat === format)) {
          throw new Error(`Saved stream contract for ${node.id} does not match ${node.blockType} on ${selected.transport}.`);
        }
        if (explicitFormat) {
          const authored = resolved.parametersByNodeId[node.id]?.payload_format?.value ??
            (explicitFormat.kind === 'literal' ? explicitFormat.value : undefined);
          if (authored !== format) {
            throw new Error(`Explicit payload_format conflicts with the saved stream contract for ${node.id}.`);
          }
        }
        if (studioProducer === 'waterfall') {
          parameterEntries.delete('binary_snapshot');
          parameterEntries.delete('incremental_rows');
          if (selected.wire === 'binary') {
            const incremental = format === 'waterfall-rows-binary-v1';
            const flag = incremental ? 'incremental_rows' : 'binary_snapshot';
            if (blockDetails && !blockDetails.parameters.some(p => p.name === flag))
              throw Error('Binary waterfall requires updated Studio blocks. Select JSON in Layout Editor.');
            validateBinaryWaterfall(incremental, node, (name) => {
              const meta = blockDetails?.parameters.find(p => p.name === name);
              return meta && (meta.readOnly || !meta.mutable) ? meta.defaultValue : parameterValue(name);
            });
            parameterEntries.set(flag, { kind: 'literal', value: true });
          }
        }
        parameterEntries.set('payload_format', { kind: 'literal', value: format });
      }

      const sortedParameterEntries = [...parameterEntries.entries()].sort(([left], [right]) => left.localeCompare(right));
      if (sortedParameterEntries.length > 0) {
        sortedParameterEntries.forEach(([name]) => {
          if (name === 'name') {
            return;
          }

          // Only the saved tuple selects the WebSocket encoding.
          if (studioProducer === 'waterfall' && ['binary_snapshot', 'incremental_rows'].includes(name)) {
            lines.push(...indent([`    ${name}: true`]));
            return;
          }
          const value = parameterValue(name);
          const parameterMeta = blockDetails?.parameters.find((candidate) => candidate.name === name);
          // Legacy layout keys are only identifiable once the block is known.
          if (name === 'ui_constraints' && blockDetails && !parameterMeta) return;
          if (shouldOmitParameterForBlock(node.blockType, name, value, parameterMeta)) {
            return;
          }
          // Saved documents can still carry fields that reflection now marks read-only.
          if (parameterMeta && (parameterMeta.readOnly || !parameterMeta.mutable)) {
            return;
          }
          const rendered = renderParameterValue(value, parameterMeta);
          lines.push(...indent(`${name}: ${rendered}`.split('\n'), 6));
        });
      }
    });
  }

  lines.push(`connections:`);
  if (edges.length === 0) {
    lines.push(...indent(['[]']));
  } else {
    edges.forEach((edge) => {
      const sourcePort = edge.source.portId ?? 'out';
      const targetPort = edge.target.portId ?? 'in';
      lines.push(
        ...indent([
          `- [${encodeYamlString(edge.source.nodeId)}, ${sanitizeScalar(sourcePort)}, ${encodeYamlString(edge.target.nodeId)}, ${sanitizeScalar(targetPort)}]`,
        ]),
      );
    });
  }

  return `${lines.join('\n')}\n`;
}

export function toGrctrlContentSubmission(
  document: GraphDocument,
  options?: ToGrctrlContentSubmissionOptions,
): GrcExport & { blockInstanceIds: string[] } {
  const resolved = resolveGraphVariables(document);
  const runtimeGraph = buildRuntimeGraph(document, resolved, options?.blockDetailsByType);
  const content = serializeGraphDocumentToInlineGrc(document, runtimeGraph, resolved, options);

  return {
    graphName: document.metadata.name,
    content,
    contentHash: stableHash(content),
    blockInstanceIds: runtimeGraph.nodes.map((node) => node.id),
  };
}

export { stableHash };
