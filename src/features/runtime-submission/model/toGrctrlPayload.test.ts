import { mapBlockDetailsDto } from '../../../lib/api/block-details';
import { blockDetailsDtoSchema } from '../../../lib/dto/block-details';
import { describe, expect, it } from 'vitest';
import { toGrctrlContentSubmission } from './toGrctrlPayload';
import { parseGraphDocument } from '../../graph-document/model/schema';
import { binaryWaterfall, rowWaterfall, producers } from '../../graph-editor/runtime/producer-contracts';
import type { GraphDocument } from '../../graph-document/model/types';
import {
  NOTE_BLOCK_TYPE,
  VIRTUAL_SINK_BLOCK_TYPE,
  VIRTUAL_SOURCE_BLOCK_TYPE,
} from '../../graph-editor/model/virtual-routing';
import type { BlockDetails } from '../../../lib/api/block-details';

function makeDocument(name: string, uiConstraintsValue: string): GraphDocument {
  return {
    format: 'gr4-studio.graph',
    version: 2,
    metadata: {
      name,
    },
    graph: {
      nodes: [
        {
          id: 'http_sink_1',
          blockType: 'gr::incubator::http::HttpTimeSeriesSink<float32>',
          title: 'HttpTimeSeriesSink',
          position: { x: 0, y: 0 },
          parameters: {
            ui_constraints: { kind: 'expression', expr: uiConstraintsValue },
            bind_port: { kind: 'expression', expr: '8080' },
          },
        },
      ],
      edges: [],
    },
  };
}

function makeVectorSettingsDocument(name: string): GraphDocument {
  return {
    format: 'gr4-studio.graph',
    version: 2,
    metadata: {
      name,
    },
    graph: {
      nodes: [
        {
          id: 'pfb_1',
          blockType: 'gr::incubator::pfb::PfbArbResampler<float32>',
          title: 'PfbArbResampler<float32>',
          position: { x: 0, y: 0 },
          parameters: {
            taps: { kind: 'expression', expr: '' },
            gain: { kind: 'expression', expr: '' },
            name: { kind: 'expression', expr: 'pfb_1' },
          },
        },
      ],
      edges: [],
    },
  };
}

function makeStudioSeriesSinkDetails(): BlockDetails {
  return {
    blockTypeId: 'gr::studio::StudioSeriesSink<float32>',
    displayName: 'StudioSeriesSink<float32>',
    description: 'Studio series sink',
    parameters: [
      {
        name: 'autoscale',
        label: 'autoscale',
        defaultValue: 'true',
        mutable: true,
        readOnly: false,
        valueType: 'bool',
        valueKind: 'scalar',
      },
      {
        name: 'endpoint',
        label: 'endpoint',
        defaultValue: 'http://127.0.0.1:18080/snapshot',
        mutable: true,
        readOnly: false,
        valueType: 'string',
        valueKind: 'scalar',
      },
      {
        name: 'update_ms',
        label: 'update_ms',
        defaultValue: '250',
        mutable: true,
        readOnly: false,
        valueType: 'int',
        valueKind: 'scalar',
      },
    ],
    inputPorts: [],
    outputPorts: [],
  };
}

function makeStudio2DSeriesSinkDetails(): BlockDetails {
  return {
    blockTypeId: 'gr::studio::Studio2DSeriesSink<float32>',
    displayName: 'Studio2DSeriesSink<float32>',
    description: 'Studio 2D series sink',
    parameters: [
      {
        name: 'endpoint',
        label: 'endpoint',
        defaultValue: 'http://127.0.0.1:18081/xy',
        mutable: true,
        readOnly: false,
        valueType: 'string',
        valueKind: 'scalar',
      },
      {
        name: 'transport',
        label: 'transport',
        defaultValue: 'websocket',
        mutable: true,
        readOnly: false,
        valueType: 'string',
        valueKind: 'scalar',
      },
      {
        name: 'x_label',
        label: 'x_label',
        defaultValue: 'x',
        mutable: true,
        readOnly: false,
        valueType: 'string',
        valueKind: 'scalar',
      },
      {
        name: 'y_label',
        label: 'y_label',
        defaultValue: 'y',
        mutable: true,
        readOnly: false,
        valueType: 'string',
        valueKind: 'scalar',
      },
    ],
    inputPorts: [],
    outputPorts: [],
  };
}

function makeSoapySourceDetails(): BlockDetails {
  return {
    blockTypeId: 'gr::blocks::sdr::SoapySource<complex<float32>>',
    displayName: 'SoapySource<complex<float32>>',
    description: 'SoapySDR source',
    parameters: [
      {
        name: 'frequency',
        label: 'frequency',
        mutable: true,
        readOnly: false,
        valueType: 'float64_vector',
        valueKind: 'scalar',
        isCollectionLike: true,
      },
      {
        name: 'rx_bandwidths',
        label: 'rx_bandwidths',
        mutable: true,
        readOnly: false,
        valueType: 'float64_vector',
        valueKind: 'scalar',
        isCollectionLike: true,
      },
      {
        name: 'float_taps',
        label: 'float_taps',
        mutable: true,
        readOnly: false,
        valueType: 'float_vector',
        declaredType: 'float32_vector',
        valueKind: 'scalar',
        isCollectionLike: true,
      },
    ],
    inputPorts: [],
    outputPorts: [],
  };
}

function makeFloatScalarDetails(): BlockDetails {
  return {
    blockTypeId: 'gr::testing::FloatBlock',
    displayName: 'FloatBlock',
    parameters: [
      {
        name: 'sample_rate',
        label: 'sample_rate',
        mutable: true,
        readOnly: false,
        valueType: 'float',
        valueKind: 'scalar',
      },
      {
        name: 'gain',
        label: 'gain',
        mutable: true,
        readOnly: false,
        valueType: 'float32',
        valueKind: 'scalar',
      },
      {
        name: 'count',
        label: 'count',
        mutable: true,
        readOnly: false,
        valueType: 'int',
        valueKind: 'scalar',
      },
    ],
    inputPorts: [],
    outputPorts: [],
  };
}

describe('binary waterfall submission without panels', () => {
  function waterfall(input: string, rate: number): GraphDocument {
    return {
      format: 'gr4-studio.graph', version: 2, metadata: { name: 'RF', studio: { panels: [] } },
      graph: {
        nodes: [{
          id: 'history', blockType: `gr::studio::StudioWaterfallSink<${input}>`, position: { x: 0, y: 0 },
          parameters: {
            transport: { kind: 'literal', value: 'websocket' },
            sample_rate: { kind: 'literal', value: rate },
          },
          stream: { contracts: [binaryWaterfall] },
        }],
        edges: [],
      },
    };
  }

  it.each(['complex64', 'complex<float32>', 'std::complex<float32>'])('counts the header at the 1024-point, 5 s boundary for %s', (input) => {
    expect(toGrctrlContentSubmission(waterfall(input, 838656)).content).toContain('binary_snapshot: true');
    expect(() => toGrctrlContentSubmission(waterfall(input, 838657))).toThrow(/history.*16 MiB.*4096.*1024.*4095.*time_span/);
  });

  it('selects exactly one encoding by saved contract and validates the row bound', () => {
    const doc = waterfall('float32', 65536);
    const n = doc.graph.nodes[0];
    n.stream = { contracts: [rowWaterfall] };
    n.parameters.binary_snapshot = { kind: 'literal', value: true };
    const yaml = toGrctrlContentSubmission(doc).content;
    expect(yaml).toContain('incremental_rows: true');
    expect(yaml).not.toContain('binary_snapshot:');
    n.parameters.fft_size = { kind: 'literal', value: 2 };
    expect(() => toGrctrlContentSubmission(doc)).toThrow(/65536 rows/);
  });

  it('uses half the bins for real input and counts only whole frames', () => {
    expect(toGrctrlContentSubmission(waterfall('float32', 1677516)).content).toContain('binary_snapshot: true');
    expect(() => toGrctrlContentSubmission(waterfall('float32', 1677517))).toThrow(/8192 rows × 512 bins/);
  });

  it('uses the resolved settings, reflected defaults and native float32 product', () => {
    const document = waterfall('complex64', 1);
    const node = document.graph.nodes[0];
    node.parameters.sample_rate = { kind: 'expression', expr: '10 + 1' };
    const details: BlockDetails = {
      blockTypeId: node.blockType, displayName: 'Waterfall', inputPorts: [], outputPorts: [],
      parameters: ['binary_snapshot', 'time_span', 'fft_size'].map((name, index) => ({
        name, label: name, mutable: true, readOnly: false, valueKind: 'scalar',
        defaultValue: ['false', '381207.28125', '1024'][index],
      })),
    };
    const options = { blockDetailsByType: new Map([[node.blockType, details]]) };
    // 11 × 381207.28125 rounds down from 4193280.09375 to exactly 4095 FFT frames.
    expect(toGrctrlContentSubmission(document, options).content).toContain('sample_rate: 11');
    details.parameters[2].defaultValue = '2048';
    expect(() => toGrctrlContentSubmission(document, options)).toThrow(/2048 rows × 2048 bins/);
    node.parameters.fft_size = { kind: 'expression', expr: '2 * 512' };
    expect(toGrctrlContentSubmission(document, options).content).toContain('fft_size: 1024');
    node.parameters.sample_rate = { kind: 'expression', expr: '6 * 2' };
    expect(() => toGrctrlContentSubmission(document, options)).toThrow(/16 MiB/);
    node.parameters.time_span = { kind: 'literal', value: 1 };
    expect(toGrctrlContentSubmission(document, options).content).toContain('binary_snapshot: true');
  });

  it('rejects overflow and one oversized row, and leaves JSON selection independent', () => {
    const document = waterfall('complex64', 1e30);
    const node = document.graph.nodes[0];
    node.parameters.time_span = { kind: 'literal', value: 1e30 };
    expect(() => toGrctrlContentSubmission(document)).toThrow(/16 MiB/);
    node.parameters.time_span = { kind: 'literal', value: 0 };
    node.parameters.fft_size = { kind: 'literal', value: 4194304 };
    expect(() => toGrctrlContentSubmission(document)).toThrow(/16 MiB/);
    expect(() => toGrctrlContentSubmission(document)).toThrow(/One row.*fft_size/);
    const json = waterfall('complex64', 838657);
    json.graph.nodes[0].stream = { contracts: producers.waterfall.contracts };
    expect(toGrctrlContentSubmission(json).content).not.toContain('binary_snapshot');
  });
});

describe('toGrctrlContentSubmission', () => {
  it.each([
    ['[Draft RF capture', '"[Draft RF capture"'],
    ['true', '"true"'],
    ['  Récepteur 📻\r\n\n  "Gain" \\ # notes\t  ', '"  Récepteur 📻\\r\\n\\n  \\"Gain\\" \\\\ # notes\\t  "'],
    ['page\f\u0000\u007f', '"page\\x0c\\x00\\x7f"'],
  ])('exports description %j as a YAML string without changing its text', (description, encoded) => {
    const document = makeDocument('RF capture', '{}');
    document.metadata.description = description;

    const { content } = toGrctrlContentSubmission(document);
    expect(content.split('\n')).toContain('  description: ' + encoded);
  });

  it('quotes scalar-looking instance IDs in block names and on both ends of connections', () => {
    const document = makeDocument('RF capture', '{}');
    document.graph.nodes = [
      { id: 'true', blockType: 'gr::testing::NullSource<float32>', position: { x: 0, y: 0 }, parameters: {} },
      { id: '0xFF', blockType: 'gr::testing::NullSink<float32>', position: { x: 100, y: 0 }, parameters: {} },
    ];
    document.graph.edges = [{
      id: 'edge',
      source: { nodeId: 'true', portId: 'out' },
      target: { nodeId: '0xFF', portId: 'in' },
    }];

    const { content } = toGrctrlContentSubmission(document);
    expect(content.split('\n')).toContain('      name: "true"');
    expect(content.split('\n')).toContain('      name: "0xFF"');
    expect(content.split('\n')).toContain('  - ["true", out, "0xFF", in]');
  });

  it('omits read-only defaults and persisted values from runtime settings', () => {
    const document = makeDocument('readonly-fields', '{}');
    const node = document.graph.nodes[0];
    node.parameters.stride = { kind: 'literal', value: 0 };
    node.parameters.unique_name = { kind: 'literal', value: 'stale-runtime-name' };
    const details: BlockDetails = {
      blockTypeId: node.blockType,
      displayName: 'Test block',
      parameters: [
        ...['stride', 'input_chunk_size', 'output_chunk_size', 'unique_name'].map((name) => ({
          name,
          label: name,
          defaultValue: '1',
          mutable: false,
          readOnly: true,
          valueType: 'uint32',
          valueKind: 'scalar' as const,
        })),
        { name: 'bind_port', label: 'bind_port', defaultValue: '80', mutable: true, readOnly: false, valueType: 'int', valueKind: 'scalar' },
      ],
      inputPorts: [],
      outputPorts: [],
    };
    const submission = toGrctrlContentSubmission(document, {
      blockDetailsByType: new Map([[node.blockType, details]]),
    });
    expect(submission.content).not.toMatch(/(?:stride|input_chunk_size|output_chunk_size|unique_name):/);
    expect(submission.content).toContain('bind_port: 8080');
    expect(submission.content).toContain('name: "http_sink_1"');
  });

  it('emits runtime importer block shape with block type in id and instance name in parameters.name', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'runtime-shape' },
      graph: {
        nodes: [
          {
            id: 'gr__testing__NullSink_float32__5',
            blockType: 'gr::testing::NullSink<float32>',
            title: 'NullSink<float32>',
            position: { x: 0, y: 0 },
            parameters: {},
          },
          {
            id: 'gr__testing__NullSource_float32__2',
            blockType: 'gr::testing::NullSource<float32>',
            title: 'NullSource<float32>',
            position: { x: 100, y: 0 },
            parameters: {},
          },
        ],
        edges: [
          {
            id: 'edge_1',
            source: { nodeId: 'gr__testing__NullSource_float32__2', portId: 'out' },
            target: { nodeId: 'gr__testing__NullSink_float32__5', portId: 'in' },
          },
        ],
      },
    };

    const submission = toGrctrlContentSubmission(document);
    expect(submission.content).toContain('- id: "gr::testing::NullSink<float32>"');
    expect(submission.content).toContain('- id: "gr::testing::NullSource<float32>"');
    expect(submission.content).toContain('name: "gr__testing__NullSink_float32__5"');
    expect(submission.content).toContain('name: "gr__testing__NullSource_float32__2"');
    expect(submission.content).toContain(
      '- ["gr__testing__NullSource_float32__2", out, "gr__testing__NullSink_float32__5", in]',
    );
    expect(submission.content).not.toContain('  block:');
    expect(submission.content).not.toContain('  title:');
  });

  it('omits a confirmed legacy layout copy from runtime parameters and retains the editor position', () => {
    const legacy = makeDocument('graph', '"{x: 23, y: -17}"');
    const node = legacy.graph.nodes[0];
    node.position = { x: 23, y: -17 };
    const reopened = parseGraphDocument(legacy);
    expect(reopened.graph.nodes[0].position).toEqual(node.position);
    expect(reopened.graph.nodes[0].parameters).toHaveProperty('bind_port');
    const details: BlockDetails = {
      blockTypeId: node.blockType, displayName: 'HTTP sink', inputPorts: [], outputPorts: [],
      parameters: [{ name: 'bind_port', label: 'Port', mutable: true, readOnly: false, valueKind: 'scalar' }],
    };
    for (const graph of [legacy, reopened]) {
      const { content } = toGrctrlContentSubmission(graph, { blockDetailsByType: new Map([[node.blockType, details]]) });
      expect(content).not.toContain('ui_constraints');
      expect(content).not.toContain('position:');
      expect(content).toContain('bind_port: 8080');
    }
  });

  it('omits blank parameters from export instead of sending empty strings', () => {
    const submission = toGrctrlContentSubmission(makeVectorSettingsDocument('graph'));

    expect(submission.content).not.toContain('taps: ""');
    expect(submission.content).not.toContain('taps:');
    expect(submission.content).not.toContain('gain: ""');
    expect(submission.content).not.toContain('gain:');
  });

  it.each(['*.wav', '&name', '!note', '?'])('quotes %s, which YAML does not read as text', (text) => {
    const document = makeVectorSettingsDocument('graph');
    document.graph.nodes[0].parameters.gain = { kind: 'literal', value: text };
    expect(toGrctrlContentSubmission(document).content).toContain(`gain: "${text}"`);
  });

  it('continues to serialize non-empty scalar parameters normally', () => {
    const document = makeVectorSettingsDocument('graph');
    document.graph.nodes[0].parameters.gain = { kind: 'expression', expr: '1.0' };
    const submission = toGrctrlContentSubmission(document);

    expect(submission.content).not.toContain('taps:');
    expect(submission.content).toContain('gain: 1');
  });

  it('keeps integer-looking variable results typed as floats for float scalar parameters', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: {
        name: 'float-scalars',
        studio: {
          panels: [],
          variables: [
            {
              id: 'var-rate',
              name: 'rf_sample_rate',
              binding: { kind: 'literal', value: 400e3 },
            },
            {
              id: 'var-gain',
              name: 'quad_gain',
              binding: { kind: 'expression', expr: '400e3 / (2 * 3.141592653589793 * 75e3)' },
            },
          ],
        },
      },
      graph: {
        nodes: [
          {
            id: 'float_1',
            blockType: 'gr::testing::FloatBlock',
            title: 'FloatBlock',
            position: { x: 0, y: 0 },
            parameters: {
              sample_rate: { kind: 'expression', expr: 'rf_sample_rate' },
              gain: { kind: 'expression', expr: 'quad_gain' },
              count: { kind: 'literal', value: 400000 },
            },
          },
        ],
        edges: [],
      },
    };

    const submission = toGrctrlContentSubmission(document, {
      blockDetailsByType: new Map([['gr::testing::FloatBlock', makeFloatScalarDetails()]]),
    });

    expect(submission.content).toContain('sample_rate: 400000.0');
    expect(submission.content).toContain('gain: 0.8488263631567752');
    expect(submission.content).toContain('count: 400000');
  });

  it('submits map, complex and complex vector defaults with their declared types', () => {
    const block = mapBlockDetailsDto(blockDetailsDtoSchema.parse({
      id: 'example', name: 'Example', parameters: [
        { name: 'coeff', declared_type: 'complex32', default: { real: 1, imag: -1 } },
        { name: 'values', declared_type: 'complex64_vector', default: [{ real: 2, imag: 3 }] },
        { name: 'options', declared_type: 'map', default: { enabled: true } },
      ],
    }));
    const { content } = toGrctrlContentSubmission({
      format: 'gr4-studio.graph', version: 2, metadata: { name: 'structured defaults' },
      graph: { nodes: [{ id: 'a', blockType: 'example', position: { x: 0, y: 0 }, parameters: {} }], edges: [] },
    }, { blockDetailsByType: new Map([['example', block]]) });
    expect(content).toContain('coeff: !!complex32 (1, -1)');
    expect(content).toContain('values: !!complex64\n        - (2, 3)');
    expect(content).toContain('options: {"enabled":true}');
  });

  it('preserves typed strings and exact wide integers in executable YAML', () => {
    const block = mapBlockDetailsDto(blockDetailsDtoSchema.parse({
      id: 'example', name: 'Example', parameters: [
        { name: 'empty', declared_type: 'str', default: 'nonempty' },
        { name: 'numeric_text', declared_type: 'str', default: '0xFF' },
        { name: 'boolean_text', declared_type: 'str', default: 'true' },
        { name: 'spaces', declared_type: 'str', default: ' text\n' },
        { name: 'count', declared_type: 'uint64', default: '18446744073709551615' },
        { name: 'signed', declared_type: 'int64', default: '-9223372036854775808' },
      ],
    }));
    const document: GraphDocument = {
      format: 'gr4-studio.graph', version: 2, metadata: { name: 'typed defaults' },
      graph: { nodes: [{ id: 'a', blockType: 'example', position: { x: 0, y: 0 },
        parameters: { empty: { kind: 'literal', value: '' } } }], edges: [] },
    };
    const options = { blockDetailsByType: new Map([['example', block]]) };
    const { content } = toGrctrlContentSubmission(document, options);
    expect(content).toContain('empty: ""');
    expect(content).toContain('numeric_text: "0xFF"');
    expect(content).toContain('boolean_text: "true"');
    expect(content).toContain('spaces: " text\\n"');
    expect(content).toContain('count: !!uint64 18446744073709551615');
    expect(content).toContain('signed: !!int64 -9223372036854775808');
    document.graph.nodes[0].parameters.count = { kind: 'literal', value: 9007199254740992 };
    expect(() => toGrctrlContentSubmission(document, options)).toThrow('exact decimal text');
  });

  it('adds YAML sequence type tags for typed vector parameters from block metadata', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'soapy-source' },
      graph: {
        nodes: [
          {
            id: 'soapy_1',
            blockType: 'gr::blocks::sdr::SoapySource<complex<float32>>',
            title: 'SoapySource<complex<float32>>',
            position: { x: 0, y: 0 },
            parameters: {
              frequency: { kind: 'literal', value: '[991000000.0]' },
              rx_bandwidths: { kind: 'literal', value: '[200000.0]' },
              float_taps: { kind: 'literal', value: '[1.0, 2.0]' },
            },
          },
        ],
        edges: [],
      },
    };

    const submission = toGrctrlContentSubmission(document, {
      blockDetailsByType: new Map([['gr::blocks::sdr::SoapySource<complex<float32>>', makeSoapySourceDetails()]]),
    });

    expect(submission.content).toContain('frequency: !!float64 [991000000.0]');
    expect(submission.content).toContain('rx_bandwidths: !!float64 [200000.0]');
    expect(submission.content).toContain('float_taps: !!float32 [1.0, 2.0]');
  });

  it('does not duplicate an explicit YAML type tag on vector parameters', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'soapy-source' },
      graph: {
        nodes: [
          {
            id: 'soapy_1',
            blockType: 'gr::blocks::sdr::SoapySource<complex<float32>>',
            title: 'SoapySource<complex<float32>>',
            position: { x: 0, y: 0 },
            parameters: {
              frequency: { kind: 'literal', value: '!!float64 [991000000.0]' },
            },
          },
        ],
        edges: [],
      },
    };

    const submission = toGrctrlContentSubmission(document, {
      blockDetailsByType: new Map([['gr::blocks::sdr::SoapySource<complex<float32>>', makeSoapySourceDetails()]]),
    });

    expect(submission.content).toContain('frequency: !!float64 [991000000.0]');
    expect(submission.content).not.toContain('frequency: !!float64 !!float64');
  });

  it('fills missing parameters from block details defaults when available', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'studio-series-sink' },
      graph: {
        nodes: [
          {
            id: 'sink_1',
            blockType: 'gr::studio::StudioSeriesSink<float32>',
            stream: { contracts: [{ transport: 'websocket', wire: 'json', payloadFormat: 'series-window-json-v1' }] },
            title: 'StudioSeriesSink<float32>',
            position: { x: 0, y: 0 },
            parameters: {
              name: { kind: 'expression', expr: 'sink_1' },
              transport: { kind: 'literal', value: 'websocket' },
            },
          },
        ],
        edges: [],
      },
    };

    const submission = toGrctrlContentSubmission(document, {
      blockDetailsByType: new Map([[ 'gr::studio::StudioSeriesSink<float32>', makeStudioSeriesSinkDetails() ]]),
    });

    expect(submission.content).toContain('autoscale: true');
    expect(submission.content).not.toContain('endpoint:');
    expect(submission.content).toContain('update_ms: 250');
  });

  it('omits legacy scalar StudioSeriesSink x-axis bounds from runtime export', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'studio-series-sink' },
      graph: {
        nodes: [
          {
            id: 'sink_1',
            blockType: 'gr::studio::StudioSeriesSink<float32>',
            stream: { contracts: [{ transport: 'websocket', wire: 'json', payloadFormat: 'series-window-json-v1' }] },
            title: 'StudioSeriesSink<float32>',
            position: { x: 0, y: 0 },
            parameters: {
              name: { kind: 'expression', expr: 'sink_1' },
              transport: { kind: 'literal', value: 'websocket' },
              x_min: { kind: 'literal', value: '-2' },
              x_max: { kind: 'literal', value: '2' },
              y_min: { kind: 'literal', value: '-1' },
              y_max: { kind: 'literal', value: '1' },
            },
          },
        ],
        edges: [],
      },
    };

    const submission = toGrctrlContentSubmission(document);

    expect(submission.content).not.toContain('x_min:');
    expect(submission.content).not.toContain('x_max:');
    expect(submission.content).toContain('y_min: -1');
    expect(submission.content).toContain('y_max: 1');
  });

  it('omits descriptor-managed Studio2DSeriesSink endpoints while keeping XY metadata in runtime export', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'studio-xy-sink' },
      graph: {
        nodes: [
          {
            id: 'xy_sink_1',
            blockType: 'gr::studio::Studio2DSeriesSink<float32>',
            stream: { contracts: [{ transport: 'websocket', wire: 'json', payloadFormat: 'series2d-xy-json-v1' }] },
            title: 'Studio2DSeriesSink<float32>',
            position: { x: 0, y: 0 },
            parameters: {
              name: { kind: 'expression', expr: 'xy_sink_1' },
              transport: { kind: 'literal', value: 'websocket' },
              endpoint: { kind: 'literal', value: 'http://legacy-host:18081/legacy-xy' },
              x_label: { kind: 'literal', value: 'Horizontal position' },
              y_label: { kind: 'literal', value: 'Vertical position' },
              series_labels: { kind: 'literal', value: 'Observed point' },
              render_mode: { kind: 'literal', value: 'scatter' },
              x_min: { kind: 'literal', value: '0' },
              x_max: { kind: 'literal', value: '1000' },
              y_min: { kind: 'literal', value: '-120' },
              y_max: { kind: 'literal', value: '120' },
            },
          },
        ],
        edges: [],
      },
    };

    const submission = toGrctrlContentSubmission(document, {
      blockDetailsByType: new Map([['gr::studio::Studio2DSeriesSink<float32>', makeStudio2DSeriesSinkDetails()]]),
    });

    expect(submission.content).not.toContain('endpoint:');
    expect(submission.content).toContain('transport: "websocket"');
    expect(submission.content).toContain('x_label: "Horizontal position"');
    expect(submission.content).toContain('y_label: "Vertical position"');
    expect(submission.content).toContain('series_labels: Observed point');
    expect(submission.content).toContain('render_mode: scatter');
    expect(submission.content).toContain('x_min: 0');
    expect(submission.content).toContain('x_max: 1000');
    expect(submission.content).toContain('y_min: -120');
    expect(submission.content).toContain('y_max: 120');
  });

  it('exports the saved payload format without block details hydration', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'studio-power-spectrum-sink' },
      graph: {
        nodes: [
          {
            id: 'spectrum_1',
            blockType: 'gr::studio::StudioPowerSpectrumSink<complex<float32>>',
            stream: { contracts: [{ transport: 'websocket', wire: 'binary', payloadFormat: 'dataset-xy-json-v1' }] },
            title: 'StudioPowerSpectrumSink<complex<float32>>',
            position: { x: 0, y: 0 },
            parameters: {
              name: { kind: 'expression', expr: 'spectrum_1' },
              transport: { kind: 'literal', value: 'websocket' },
            },
          },
        ],
        edges: [],
      },
    };

    const submission = toGrctrlContentSubmission(document);

    expect(submission.content).toContain('- id: "gr::studio::StudioPowerSpectrumSink<complex<float32>>"');
    expect(submission.content).toContain('payload_format: dataset-xy-json-v1');
  });

  it('produces deterministic output and hash for equivalent documents', () => {
    const left = toGrctrlContentSubmission(makeDocument('graph', '"{}"'));
    const right = toGrctrlContentSubmission(makeDocument('graph', '"{}"'));

    expect(left.content).toBe(right.content);
    expect(left.contentHash).toBe(right.contentHash);
  });

  it('changes content hash when graph content changes', () => {
    const left = toGrctrlContentSubmission(makeDocument('graph-a', '"{}"'));
    const right = toGrctrlContentSubmission(makeDocument('graph-b', '"{}"'));

    expect(left.contentHash).not.toBe(right.contentHash);
  });

  function bypassOptions(port: Partial<BlockDetails['inputPorts'][number]> = {}) {
    const middle: BlockDetails = {
      blockTypeId: 'gr::testing::Middle<float32>', displayName: 'Middle', parameters: [],
      inputPorts: [{ name: 'in', direction: 'input', cardinalityKind: 'fixed', ...port }],
      outputPorts: [{ name: 'out', direction: 'output', cardinalityKind: 'fixed', ...port }],
    };
    return { blockDetailsByType: new Map([[middle.blockTypeId, middle]]) };
  }

  function bypassGraph(lanes: number): GraphDocument {
    const node = (id: string) => ({ id, blockType: 'test', parameters: {}, position: { x: 0, y: 0 } });
    const indices = Array.from({ length: lanes }, (_, i) => i);
    return {
      format: 'gr4-studio.graph', version: 2, metadata: { name: 'saved bypass' },
      graph: {
        nodes: [
          { ...node('mid'), blockType: 'gr::testing::Middle<float32>', executionMode: 'bypassed' },
          ...indices.flatMap(i => [node('s' + i), node('d' + i)]),
        ],
        edges: indices.flatMap(i => [
          { id: 'a' + i, source: { nodeId: 's' + i, portId: 'out' }, target: { nodeId: 'mid', portId: 'in#' + i } },
          { id: 'b' + i, source: { nodeId: 'mid', portId: 'out#' + i }, target: { nodeId: 'd' + i, portId: 'in' } },
        ]),
      },
    };
  }

  it('refuses a saved two-lane bypass before generating cross-connections', () => {
    const document = bypassGraph(2);
    const two = bypassOptions({ collectionKind: 'fixed', fixedExtent: 2 });
    expect(() => toGrctrlContentSubmission(document, two)).toThrow('Cannot bypass "mid"');
    expect(() => toGrctrlContentSubmission(document)).toThrow('Cannot bypass "mid"');
    expect(() => toGrctrlContentSubmission(bypassGraph(1), two)).toThrow('Cannot bypass "mid"');
    expect(document).toEqual(bypassGraph(2));
  });

  it('rechecks a bypass against evaluated counts and retained dangling endpoints', () => {
    const document = bypassGraph(1);
    const options = bypassOptions({ cardinalityKind: 'dynamic', countSource: 'setting', sizeParameter: 'width' });
    for (const expr of ['0', '2', 'missing']) {
      document.graph.nodes[0].parameters.width = { kind: 'expression', expr };
      expect(() => toGrctrlContentSubmission(document, options)).toThrow('Cannot bypass "mid"');
    }
    document.graph.nodes[0].parameters.width = { kind: 'expression', expr: '2 - 1' };
    expect(toGrctrlContentSubmission(document, options).content).toContain('- ["s0", out, "d0", in]');
    document.graph.edges[0].target.portId = 'in#1';
    expect(() => toGrctrlContentSubmission(document, options)).toThrow('Cannot bypass "mid"');
  });

  it('rewires a linear bypass chain but rejects a cycle without an upstream source', () => {
    const document = bypassGraph(1);
    const options = bypassOptions({ collectionKind: 'fixed', fixedExtent: 1 });
    const { nodes, edges } = document.graph;
    nodes.push({ ...nodes[0], id: 'next' });
    edges[1].source.nodeId = 'next';
    edges.push({ id: 'chain', source: { nodeId: 'mid', portId: 'out#0' }, target: { nodeId: 'next', portId: 'in#0' } });
    expect(toGrctrlContentSubmission(document, options).content).toContain('- ["s0", out, "d0", in]');
    edges[0].source = { nodeId: 'next', portId: 'out#0' };
    expect(() => toGrctrlContentSubmission(document, options)).toThrow('bypass cycle');
  });

  it('keeps fan-out on a singleton array but refuses two upstream sources', () => {
    const document = bypassGraph(2);
    const options = bypassOptions({ collectionKind: 'fixed', fixedExtent: 1 });
    const [input, first, extra, second] = document.graph.edges;
    second.source.portId = 'out#0';
    document.graph.edges = [input, first, second];
    const { content } = toGrctrlContentSubmission(document, options);
    expect(content).toContain('- ["s0", out, "d0", in]');
    expect(content).toContain('- ["s0", out, "d1", in]');
    extra.target.portId = 'in#0';
    document.graph.edges.push(extra);
    expect(() => toGrctrlContentSubmission(document, options)).toThrow('Cannot bypass "mid"');
  });

  it('omits disabled nodes and rewires bypassed linear nodes in the runtime export', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'runtime-modes' },
      graph: {
        nodes: [
          {
            id: 'source',
            blockType: 'gr::testing::NullSource<float32>',
            title: 'Source',
            position: { x: 0, y: 0 },
            parameters: {},
          },
          {
            id: 'mid',
            blockType: 'gr::testing::Middle<float32>',
            title: 'Mid',
            executionMode: 'bypassed',
            position: { x: 100, y: 0 },
            parameters: {},
          },
          {
            id: 'sink',
            blockType: 'gr::testing::NullSink<float32>',
            title: 'Sink',
            position: { x: 200, y: 0 },
            parameters: {},
          },
          {
            id: 'tail',
            blockType: 'gr::testing::NullSink<float32>',
            title: 'Tail',
            position: { x: 300, y: 0 },
            parameters: {},
          },
          {
            id: 'disabled',
            blockType: 'gr::testing::NullSink<float32>',
            title: 'Disabled',
            executionMode: 'disabled',
            position: { x: 400, y: 0 },
            parameters: {},
          },
        ],
        edges: [
          {
            id: 'edge-1',
            source: { nodeId: 'source', portId: 'out' },
            target: { nodeId: 'mid', portId: 'in' },
          },
          {
            id: 'edge-2',
            source: { nodeId: 'mid', portId: 'out' },
            target: { nodeId: 'sink', portId: 'in' },
          },
          {
            id: 'edge-3',
            source: { nodeId: 'sink', portId: 'out' },
            target: { nodeId: 'tail', portId: 'in' },
          },
          {
            id: 'edge-4',
            source: { nodeId: 'tail', portId: 'out' },
            target: { nodeId: 'disabled', portId: 'in' },
          },
        ],
      },
    };

    const submission = toGrctrlContentSubmission(document, bypassOptions());
    expect(submission.content).not.toContain('mid');
    expect(submission.content).not.toContain('disabled');
    expect(submission.content).toContain('- ["source", out, "sink", in]');
    expect(submission.content).toContain('- ["sink", out, "tail", in]');
    expect(submission.content).not.toContain('- ["source", out, "mid", in]');

    document.version = 2;
    for (const node of document.graph.nodes.filter(node => node.executionMode)) {
      node.stream = { contracts: [{ transport: 'websocket', wire: 'json', payloadFormat: 'omitted' }] };
      node.parameters.transport = { kind: 'literal', value: 'http_poll' };
    }
    expect(toGrctrlContentSubmission(document, bypassOptions()).content).toBe(submission.content);
  });

  it('expands matching virtual sink and source blocks into direct runtime connections', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'virtual-route' },
      graph: {
        nodes: [
          {
            id: 'source',
            blockType: 'gr::testing::NullSource<float32>',
            position: { x: 0, y: 0 },
            parameters: {},
          },
          {
            id: 'route_sink',
            blockType: VIRTUAL_SINK_BLOCK_TYPE,
            position: { x: 100, y: 0 },
            parameters: {
              stream_id: { kind: 'literal', value: 'audio' },
            },
          },
          {
            id: 'route_source',
            blockType: VIRTUAL_SOURCE_BLOCK_TYPE,
            position: { x: 200, y: 0 },
            parameters: {
              stream_id: { kind: 'literal', value: 'audio' },
            },
          },
          {
            id: 'sink',
            blockType: 'gr::testing::NullSink<float32>',
            position: { x: 300, y: 0 },
            parameters: {},
          },
        ],
        edges: [
          {
            id: 'edge-1',
            source: { nodeId: 'source', portId: 'out' },
            target: { nodeId: 'route_sink', portId: 'in' },
          },
          {
            id: 'edge-2',
            source: { nodeId: 'route_source', portId: 'out' },
            target: { nodeId: 'sink', portId: 'in' },
          },
        ],
      },
    };

    const submission = toGrctrlContentSubmission(document);

    expect(submission.content).not.toContain(VIRTUAL_SINK_BLOCK_TYPE);
    expect(submission.content).not.toContain(VIRTUAL_SOURCE_BLOCK_TYPE);
    expect(submission.content).toContain('- ["source", out, "sink", in]');
    expect(submission.content).not.toContain('route_sink');
    expect(submission.content).not.toContain('route_source');
  });

  it('expands one virtual sink to multiple virtual sources', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'virtual-fanout' },
      graph: {
        nodes: [
          {
            id: 'source',
            blockType: 'gr::testing::NullSource<float32>',
            position: { x: 0, y: 0 },
            parameters: {},
          },
          {
            id: 'route_sink',
            blockType: VIRTUAL_SINK_BLOCK_TYPE,
            position: { x: 100, y: 0 },
            parameters: {
              stream_id: { kind: 'literal', value: 'audio' },
            },
          },
          {
            id: 'route_source_a',
            blockType: VIRTUAL_SOURCE_BLOCK_TYPE,
            position: { x: 200, y: -40 },
            parameters: {
              stream_id: { kind: 'literal', value: 'audio' },
            },
          },
          {
            id: 'route_source_b',
            blockType: VIRTUAL_SOURCE_BLOCK_TYPE,
            position: { x: 200, y: 40 },
            parameters: {
              stream_id: { kind: 'literal', value: 'audio' },
            },
          },
          {
            id: 'sink_a',
            blockType: 'gr::testing::NullSink<float32>',
            position: { x: 300, y: -40 },
            parameters: {},
          },
          {
            id: 'sink_b',
            blockType: 'gr::testing::NullSink<float32>',
            position: { x: 300, y: 40 },
            parameters: {},
          },
        ],
        edges: [
          {
            id: 'edge-1',
            source: { nodeId: 'source', portId: 'out' },
            target: { nodeId: 'route_sink', portId: 'in' },
          },
          {
            id: 'edge-2',
            source: { nodeId: 'route_source_a', portId: 'out' },
            target: { nodeId: 'sink_a', portId: 'in' },
          },
          {
            id: 'edge-3',
            source: { nodeId: 'route_source_b', portId: 'out' },
            target: { nodeId: 'sink_b', portId: 'in' },
          },
        ],
      },
    };

    const submission = toGrctrlContentSubmission(document);

    expect(submission.content).toContain('- ["source", out, "sink_a", in]');
    expect(submission.content).toContain('- ["source", out, "sink_b", in]');
  });

  it('rejects duplicate virtual sinks for the same stream id', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'duplicate-virtual-sinks' },
      graph: {
        nodes: [
          {
            id: 'route_sink_a',
            blockType: VIRTUAL_SINK_BLOCK_TYPE,
            position: { x: 0, y: 0 },
            parameters: {
              stream_id: { kind: 'literal', value: 'audio' },
            },
          },
          {
            id: 'route_sink_b',
            blockType: VIRTUAL_SINK_BLOCK_TYPE,
            position: { x: 100, y: 0 },
            parameters: {
              stream_id: { kind: 'literal', value: 'audio' },
            },
          },
        ],
        edges: [],
      },
    };

    expect(() => toGrctrlContentSubmission(document)).toThrow(
      'Virtual route "audio" has multiple sinks',
    );
  });

  it('rejects virtual sources without matching virtual sinks', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'missing-virtual-sink' },
      graph: {
        nodes: [
          {
            id: 'route_source',
            blockType: VIRTUAL_SOURCE_BLOCK_TYPE,
            position: { x: 0, y: 0 },
            parameters: {
              stream_id: { kind: 'literal', value: 'audio' },
            },
          },
        ],
        edges: [],
      },
    };

    expect(() => toGrctrlContentSubmission(document)).toThrow(
      'Virtual source route "audio" has no matching virtual sink.',
    );
  });

  it('omits note blocks from runtime export', () => {
    const document: GraphDocument = {
      format: 'gr4-studio.graph',
      version: 2,
      metadata: { name: 'note-export' },
      graph: {
        nodes: [
          {
            id: 'source',
            blockType: 'gr::testing::NullSource<float32>',
            position: { x: 0, y: 0 },
            parameters: {},
          },
          {
            id: 'note',
            blockType: NOTE_BLOCK_TYPE,
            position: { x: 100, y: 0 },
            parameters: {
              text: { kind: 'literal', value: 'This is a note.' },
            },
          },
        ],
        edges: [],
      },
    };

    const submission = toGrctrlContentSubmission(document);

    expect(submission.content).toContain('- id: "gr::testing::NullSource<float32>"');
    expect(submission.content).not.toContain(NOTE_BLOCK_TYPE);
    expect(submission.content).not.toContain('This is a note.');
  });
});
