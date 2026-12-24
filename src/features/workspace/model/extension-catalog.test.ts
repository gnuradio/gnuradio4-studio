import { getSession } from '../../../lib/api/sessionsApi';
import manifestSchema from '../../../../sdk/manifest.schema.json';
import { binaryWaterfall, defaultStream, producers, type StreamContract } from '../../graph-editor/runtime/producer-contracts';
import { sha256 } from '../../application/runtime/verified-module';
import { decodeSpectrum } from '../../../../sdk/plotting/data';
import { parseHttpDatasetXySnapshot } from '../../application/plotting/runtime/vector-frame';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { graphDocumentFromEditor } from '../../graph-document/model/fromEditor';
import { parseGraphDocument } from '../../graph-document/model/schema';
import { editorGraphFromDocument } from '../../graph-document/model/toEditor';
import { toGrctrlContentSubmission } from '../../runtime-submission/model/toGrctrlPayload';
import { planPanel } from '../../application/panel-plan';
import { derivePlotPanelSpec } from '../../application/plotting/model/panel-spec';
import { resolveCurrentSessionStudioBindingView } from '../../runtime-session/model/runtime-binding-resolution';
import type { BlockDetails } from '../../../lib/api/block-details';
import { loadExtensionCatalog } from './extension-catalog';
import { spectrumContracts, spectrumPlotParameters } from './declarative-contracts';
import { appendTransportContract, compatibleView, contractChoices, eligibleVisualizations, selectContract, streamSuggestion } from './declarative-authoring';
import { installDeclarativeAssociations, resolveVisualization, visualizationsFor } from './visualization-registry';

const base = new URL('https://studio.example/studio/');
const id = 'org.example.spectrum';
const blockType = 'gr::example::Sink<float32>';
const pkg = { id, version: '1.0.0' };
const binding = {
  id: 'phosphor', blockType, visualization: 'builtin.phosphor',
  contracts: spectrumContracts, parameters: { phosphorDecayMs: { parameter: 'trail_ms', default: 250 } },
};
const manifest = { ...pkg, schemaVersion: 1, studioApi: { major: 1, minMinor: 0 }, bindings: [binding] };
function catalog(enabled: unknown[], manifests: Record<string, unknown>) {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(init?.redirect).toBe('error');
    expect(url.origin).toBe(base.origin);
    const value = url.pathname.endsWith('/index.json') ? { schemaVersion: 1, enabled } : manifests[url.pathname.split('/').slice(-3)[0]];
    return value === undefined ? new Response(null, { status: 404 }) : Response.json(value);
  });
  return { fetcher, load: () => loadExtensionCatalog(base, fetcher) };
}
const details: BlockDetails = {
  blockTypeId: blockType, displayName: 'External sink', inputPorts: [], outputPorts: [],
  parameters: [
    { name: 'endpoint', valueType: 'string' }, { name: 'transport', valueType: 'string' },
    { name: 'trail_ms', valueType: 'float32' },
  ].map(field => ({ ...field, label: field.name, mutable: true, readOnly: false, valueKind: 'scalar' })),
};
afterEach(() => installDeclarativeAssociations([]));

describe('declarative extension catalog', () => {
  it('loads independent providers of the same visualization and keeps graph declarations independent', async () => {
    const other = { id: 'org.other.spectrum', version: pkg.version };
    const { associations, errors } = await catalog([pkg, other], {
      [id]: manifest, [other.id]: { ...manifest, ...other },
    }).load();
    expect(errors).toEqual([]);
    installDeclarativeAssociations(associations);
    expect(eligibleVisualizations({ ...details, blockTypeId: blockType + ' ' })).toEqual([]);
    expect(eligibleVisualizations({ ...details, parameters: details.parameters.slice(0, 2) })).toEqual([]);
    expect(eligibleVisualizations(details)).toHaveLength(2);
    const [a, b] = eligibleVisualizations(details);
    const stream = streamSuggestion(contractChoices([a, b]), {})!;
    expect(compatibleView(b, stream, 'websocket')).toBe(true);

    const panel = { id: 'pane-a', nodeId: 'sink', bindingId: a.bindingId,
      visualizationId: a.visualizationId, kind: a.kind, visible: true, previewOnCanvas: false };
    const document = parseGraphDocument({
      format: 'gr4-studio.graph', version: 2, metadata: { name: 'Test', studio: { panels: [panel] } },
      graph: { nodes: [{ id: 'sink', blockType, position: { x: 0, y: 0 },
        parameters: { transport: { kind: 'literal', value: 'websocket' } }, stream }], edges: [] },
    });
    const original = toGrctrlContentSubmission(document);
    expect(original.content).toContain('payload_format:');
    expect(resolveVisualization(blockType, panel)).toBe(a);
    const nodeParameters = spectrumPlotParameters(a.parameters!, { trail_ms: '640' });
    const entry = { panel, nodeParameters, nodeBlockTypeId: blockType, producerStream: stream, bindingTransport: 'websocket' };
    expect(derivePlotPanelSpec(entry)?.view.phosphor).toMatchObject({ decayMs: 640 });
    const resolved = resolveCurrentSessionStudioBindingView({ blockTypeId: blockType, nodeInstanceId: 'sink',
      stream, parameterValues: { transport: 'websocket' }, session: {
        id: 's', name: 's', state: 'running', createdAt: '', updatedAt: '', lastError: null,
        streams: [{ id: 'sink', blockInstanceName: 'sink', transport: 'websocket', payloadFormat: 'dataset-xy-json-v1',
          path: '/sessions/s/streams/sink/ws', ready: true }],
      } });
    expect(resolved).toMatchObject({ status: 'configured', streamId: 'sink' });
    installDeclarativeAssociations([{ blockType, view: b }]);
    expect(planPanel(entry, new Set())).toHaveProperty('unavailable');
    expect(toGrctrlContentSubmission(document)).toEqual(original);
    expect(parseGraphDocument(document).metadata.studio?.panels[0]).toMatchObject(panel);
  });

  it('keeps independent transports and identifies providers of conflicting contracts', () => {
    const [http, websocket] = spectrumContracts.map(({ transport, payloadFormat, wire }) => ({ transport, payloadFormat, wire }));
    const a = { kind: 'histogram', rendererId: 'plot', visualizationId: 'builtin.phosphor',
      bindingId: id + '/a', contracts: [http, websocket] } as const;
    const b = { ...a, bindingId: 'org.other.spectrum/b', contracts: [{ ...websocket, wire: 'text' }] } as const;
    const choices = contractChoices([a, b]);
    expect(choices.map(([transport]) => transport)).toEqual(['http_poll', 'websocket']);
    expect([...choices[1][1].values()].map(candidate => [...candidate.packages])).toEqual([[id], ['org.other.spectrum']]);

    const unambiguous = streamSuggestion(choices, {});
    expect(unambiguous).toEqual({ contracts: [http] });
    expect(compatibleView(a, unambiguous, 'http_poll')).toBe(true);
    expect(compatibleView(a, unambiguous, 'websocket')).toBe(false);
    expect(compatibleView(b, unambiguous, 'websocket')).toBe(false);

    const selected = streamSuggestion(choices, { websocket: websocket.payloadFormat + ' / text' });
    expect(selected).toEqual({ contracts: [http, b.contracts[0]] });
    expect(compatibleView(a, selected, 'websocket')).toBe(false);
    expect(compatibleView(b, selected, 'websocket')).toBe(true);
    const saved = { contracts: [websocket] };
    expect(compatibleView(a, saved, 'websocket')).toBe(true);
    expect(compatibleView(b, saved, 'websocket')).toBe(false);
  });

  it('saves binary waterfall selection without changing HTTP or requiring a panel', () => {
    const blockType = 'gr::studio::StudioWaterfallSink<complex<float32>>';
    const document = parseGraphDocument({
      format: 'gr4-studio.graph', version: 2, metadata: { name: 'Waterfall producer' },
      graph: { nodes: [{ id: 'waterfall', blockType, position: { x: 0, y: 0 },
        parameters: { transport: { kind: 'literal', value: 'websocket' } },
        stream: defaultStream(blockType) }], edges: [] },
    });
    const snapshot = editorGraphFromDocument(document);
    const original = snapshot.nodes[0];
    const updated = appendTransportContract(original, binaryWaterfall);
    const saved = graphDocumentFromEditor({ ...snapshot, nodes: [updated] });
    const reopened = parseGraphDocument(JSON.parse(JSON.stringify(saved)));
    expect(reopened.graph.nodes[0].stream?.contracts).toEqual([producers.waterfall.contracts[0], binaryWaterfall]);
    expect(toGrctrlContentSubmission(reopened).content).toContain('binary_snapshot: true');
    expect(toGrctrlContentSubmission(document).content).not.toContain('binary_snapshot');
    const restored = appendTransportContract(updated, producers.waterfall.contracts[1]);
    expect(restored.stream).toEqual(original.stream);
  });


  it('adds an explicitly selected WebSocket contract after saving HTTP and uses both contracts in native YAML', () => {
    const http = { transport: 'http_poll', payloadFormat: 'dataset-xy-json-v1', wire: 'json' } as const;
    const websocket = { transport: 'websocket', payloadFormat: 'dataset-xy-json-v1', wire: 'binary' } as const;
    const alternate = { ...websocket, payloadFormat: 'org.other.spectrum.v2' };
    const first = { kind: 'histogram', rendererId: 'plot', visualizationId: 'builtin.phosphor',
      bindingId: id + '/phosphor', contracts: [http, websocket] } as const;
    const second = { ...first, bindingId: 'org.other.spectrum/phosphor', contracts: [alternate] };
    const views = [first, second];
    const initialStream = streamSuggestion(contractChoices(views), {});
    expect(initialStream).toEqual({ contracts: [http] });
    expect(compatibleView(first, initialStream, 'http_poll')).toBe(true);

    const document = parseGraphDocument({
      format: 'gr4-studio.graph', version: 2,
      metadata: { name: 'Saved HTTP graph', studio: { panels: ['http-main', 'http-copy'].map(panelId => ({
        id: panelId, nodeId: 'sink', bindingId: first.bindingId, visualizationId: first.visualizationId,
        kind: first.kind, visible: true, previewOnCanvas: false,
      })) } },
      graph: { nodes: [{ id: 'sink', blockType, position: { x: 0, y: 0 },
        parameters: { transport: { kind: 'literal', value: 'http_poll' } }, stream: initialStream }], edges: [] },
    });
    const snapshot = editorGraphFromDocument(document);
    const httpYaml = toGrctrlContentSubmission(graphDocumentFromEditor(snapshot)).content;
    expect(httpYaml).toContain('transport: http_poll');
    expect(httpYaml).toContain('payload_format: dataset-xy-json-v1');

    const [original] = snapshot.nodes;
    const switched = { ...original, parameters: { ...original.parameters, transport: { value: 'websocket', bindingKind: 'literal' as const } } };
    expect(() => toGrctrlContentSubmission(graphDocumentFromEditor({ ...snapshot, nodes: [switched] })))
      .toThrow('No saved stream contract for sink with transport websocket.');
    const available = new Map(contractChoices(views, switched.stream));
    expect([...available.keys()]).toEqual(['websocket']);
    const choices = available.get('websocket');
    expect(selectContract(choices, undefined)).toBeUndefined();
    const chosen = selectContract(choices, 'org.other.spectrum.v2 / binary');
    expect(chosen).toEqual(alternate);

    const updated = appendTransportContract(switched, chosen!);
    expect(appendTransportContract(updated, websocket)).toBe(updated);
    expect(compatibleView(first, updated.stream, 'websocket')).toBe(false);
    expect(compatibleView(second, updated.stream, 'websocket')).toBe(true);
    const saved = graphDocumentFromEditor({ ...snapshot, nodes: [updated] });
    const reopened = parseGraphDocument(JSON.parse(JSON.stringify(saved)));
    expect(reopened.graph.nodes[0].stream?.contracts).toEqual([http, alternate]);
    expect(reopened.metadata.studio?.panels).toEqual(document.metadata.studio?.panels);
    const websocketYaml = toGrctrlContentSubmission(reopened).content;
    expect(websocketYaml).toContain('transport: websocket');
    expect(websocketYaml).toContain('payload_format: org.other.spectrum.v2');

    const switchedBack = { ...updated, parameters: original.parameters };
    expect(toGrctrlContentSubmission(graphDocumentFromEditor({ ...snapshot, nodes: [switchedBack] })).content).toBe(httpYaml);
  });

  it('isolates invalid bindings and rejects executable locations, unknown decoders and claim collisions', async () => {
    const setup = catalog([pkg, { id: 'org.example.missing', version: '1.0.0' },
      { id: 'org.bad.url', version: '../1.0' }, { ...pkg, id: 'org.bad.api' },
      { ...pkg, id: 'org.duplicate.pkg' }, { ...pkg, id: 'org.duplicate.pkg', version: '2.0.0' }], {
      [id]: { ...manifest, bindings: [binding,
        { ...binding, id: 'code', entry: 'https://other.example/package.js' },
        { ...binding, id: 'decoder', contracts: [{ ...binding.contracts[0], decoderId: 'other' }] },
        { ...binding, id: 'view', visualization: 'builtin.scalar' },
        { ...binding, id: 'duplicate' }, { ...binding, id: 'duplicate' },
        { ...binding, id: 'builtin', blockType: 'gr::studio::StudioPowerSpectrumSink<float32>' }] },
      'org.bad.api': { ...manifest, id: 'org.bad.api', studioApi: { major: 2, minMinor: 0 } },
    });
    const { associations, errors } = await setup.load();
    expect(associations).toHaveLength(1);
    expect(errors).toHaveLength(9);
    expect(errors).toEqual(expect.arrayContaining([
      expect.stringContaining('org.example.missing@1.0.0'),
      expect.stringContaining('org.bad.api@1.0.0'),
      expect.stringContaining('/decoder'),
    ]));
    expect(setup.fetcher.mock.calls.every(([url]) => String(url).endsWith('.json'))).toBe(true);
  });

  it.each(['<html></html>', '{invalid json', ' '.repeat(65537)])('rejects malformed or oversized index data', async raw => {
    const fetcher = async () => new Response(raw, { headers: { 'Content-Type': 'application/json' } });
    expect(await loadExtensionCatalog(base, fetcher)).toMatchObject({ associations: [], errors: ['Invalid Studio extension index.'] });
  });

  it('ignores extension locations in graphs and runtime descriptors', async () => {
    const injected = 'https://external.example/manifest.json';
    const doc = parseGraphDocument({
      format: 'gr4-studio.graph', version: 2, metadata: {
        name: 'injected', studio: { extensionUrl: injected, panels: [{
          id: 'view', nodeId: 'sink', kind: 'series2d', visible: true,
          bindingId: injected, visualizationId: 'builtin.spectrum', entry: injected,
        }] },
      }, graph: { nodes: [], edges: [] },
    });
    expect(JSON.stringify(doc)).not.toContain('extensionUrl');
    expect(JSON.stringify(doc)).not.toContain('"entry"');
    const panel = doc.metadata.studio!.panels[0];
    expect(panel.kind !== 'control' && resolveVisualization(blockType, panel)).toBeUndefined();

    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
      id: 's', name: 's', state: 'running', created_at: '', updated_at: '', last_error: null,
      extension_url: injected, streams: [{ id: 'sink', block_instance_name: 'sink', transport: 'websocket',
        payload_format: 'dataset-xy-json-v1', ready: true, path: injected, extension_url: injected }],
    }));
    try {
      const session = await getSession('s');
      expect(JSON.stringify(session)).not.toContain('extension_url');
      expect(resolveCurrentSessionStudioBindingView({
        session, blockTypeId: blockType, nodeInstanceId: 'sink',
        parameterValues: { transport: 'websocket' }, stream: { contracts: spectrumContracts },
      })).toHaveProperty('status', 'invalid');
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      fetcher.mockRestore();
    }
  });

  it('keeps wrong wire formats and malformed payloads local to decoders', () => {
    expect(() => decodeSpectrum(new TextEncoder().encode('{"points":5}').buffer)).toThrow();
    expect(() => parseHttpDatasetXySnapshot(new Uint8Array([83, 87, 80, 83]))).toThrow();
    expect(() => parseHttpDatasetXySnapshot({
      payload_format: 'dataset-xy-json-v1', layout: 'pairs_xy', points: 2, data: [[1000, -20]],
    })).toThrow();
  });

  it('requires matching approved manifest bytes and denies executable bindings to old APIs', async () => {
    const custom = { ...pkg, schemaVersion: 2, studioApi: { major: 1, minMinor: 1 },
      visualizations: [{ id: 'view', title: 'Custom', entry: 'view.mjs', configVersion: 1 }],
      bindings: [{ id: 'binding', blockType, visualization: 'view',
        contracts: [{ transport: 'http_snapshot', wire: 'text', payloadFormat: 'org.example.data.v1' }],
        settings: { read: ['level'], write: ['level'] } }],
    };
    const hash = async (value: unknown) => {
      const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
      return Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
    };
    const approval = { ...pkg, approvedFiles: {
      'manifest.json': await hash(custom), 'view.mjs': 'a'.repeat(64),
    } };
    const accepted = await catalog([approval], { [id]: custom }).load();
    expect(accepted.associations[0].view).toMatchObject({
      visualizationId: id + '/view', bindingId: id + '/binding', rendererId: 'module',
      module: { url: base.href + 'studio-extensions/' + id + '/1.0.0/view.mjs' },
    });
    expect((await catalog([pkg], { [id]: custom }).load()).associations).toEqual([]);
    for (const candidate of [
      { ...custom, visualizations: [{ ...custom.visualizations[0], entry: '../bad.mjs' }] },
      { ...custom, studioApi: { major: 1, minMinor: 2 } },
    ]) {
      expect((await catalog([approval], { [id]: candidate }).load()).associations).toEqual([]);
      const exactInventory = { ...approval, approvedFiles: { ...approval.approvedFiles,
        'manifest.json': await hash(candidate),
      } };
      expect((await catalog([exactInventory], { [id]: candidate }).load()).associations).toEqual([]);
    }
  });
});

describe('executable bindings on Studio snapshot providers', () => {
  const spectrum = 'gr::studio::StudioPowerSpectrumSink<float32>';
  const stream = defaultStream(spectrum)!;
  const [http, websocket] = stream.contracts;

  async function loadWidget(contracts: StreamContract[], type = spectrum) {
    const widget = { ...pkg, schemaVersion: 2, studioApi: { major: 1, minMinor: 1 },
      visualizations: [{ id: 'peak', title: 'Peak', entry: 'peak.mjs', configVersion: 1 }],
      bindings: [{ id: 'peak', blockType: type, visualization: 'peak', contracts }] };
    const approvedFiles = { 'manifest.json': await sha256(new TextEncoder().encode(JSON.stringify(widget))),
      'peak.mjs': 'a'.repeat(64) };
    return catalog([{ ...pkg, approvedFiles }], { [id]: widget }).load();
  }

  it('publishes the same snapshot format identifiers in the SDK and producer contracts', () => {
    const format = manifestSchema.oneOf[1].properties.bindings.items.properties.contracts!.items.properties!.payloadFormat!;
    const published = Object.entries(producers).flatMap(([kind, producer]) => kind === 'audio' ? []
      : producer.contracts.map(contract => contract.payloadFormat));
    expect(format.anyOf?.find(choice => choice.enum)?.enum?.slice().sort()).toEqual([...new Set([...published, binaryWaterfall.payloadFormat])].sort());
    expect(format.anyOf?.some(choice => choice.pattern && new RegExp(choice.pattern).test('org.example.grid.v1'))).toBe(true);
  });

  it.each(Object.entries(producers).filter(([kind]) => kind !== 'audio'))(
    'accepts all published %s snapshot contracts', async (_kind, producer) => {
      const { errors, associations } = await loadWidget(producer.contracts, producer.blockTypes[0]);
      expect(errors).toEqual([]);
      expect(associations[0]?.view.contracts).toEqual(producer.contracts);
    });

  it('adds a qualified view alongside the built-in defaults and checks the saved stream', async () => {
    const builtins = visualizationsFor(spectrum).slice();
    expect(builtins.map(view => view.visualizationId)).toEqual(['builtin.spectrum', 'builtin.phosphor']);
    const { associations } = await loadWidget(stream.contracts);
    const view = associations[0].view;
    installDeclarativeAssociations(associations);
    expect(eligibleVisualizations({ ...details, blockTypeId: spectrum })).toEqual([...builtins, view]);
    expect(view).toMatchObject({ bindingId: id + '/peak', visualizationId: id + '/peak' });
    for (const contract of stream.contracts) {
      const entry = {
        panel: { id: 'panel', nodeId: 'sink', kind: 'visualization', bindingId: view.bindingId,
          visualizationId: view.visualizationId, visible: true, previewOnCanvas: false },
        nodeBlockTypeId: spectrum, bindingTransport: contract.transport, producerStream: stream,
      } as const;
      expect(compatibleView(view, stream, contract.transport)).toBe(true);
      expect(planPanel(entry, new Set())).toMatchObject({ rendererId: 'module', wire: contract.wire });
      for (const mismatch of [{ ...contract, wire: 'text' as const }, { ...contract, payloadFormat: 'org.example.other.v1' }]) {
        const saved = { contracts: [mismatch] };
        expect(compatibleView(view, saved, contract.transport)).toBe(false);
        expect(planPanel({ ...entry, producerStream: saved }, new Set())).toHaveProperty('unavailable');
      }
    }
    installDeclarativeAssociations([]);
    expect(visualizationsFor(spectrum)).toEqual(builtins);
  });

  it('reopens saved widget configuration with or without its package and preserves the native graph', async () => {
    const { associations } = await loadWidget(stream.contracts);
    const view = associations[0].view;
    const panel = { id: 'peak', nodeId: 'sink', kind: 'visualization', bindingId: view.bindingId,
      visualizationId: view.visualizationId, visible: false, previewOnCanvas: false,
      configVersion: 1, config: { bins: [1, 3] } } as const;
    const document = parseGraphDocument({
      format: 'gr4-studio.graph', version: 2,
      metadata: { name: 'Spectrum', studio: { panels: [panel] } },
      graph: { nodes: [{
        id: 'sink', blockType: spectrum, position: { x: 0, y: 0 }, stream,
        parameters: { transport: { kind: 'literal', value: 'websocket' } },
      }], edges: [] },
    });
    const original = toGrctrlContentSubmission(document);
    installDeclarativeAssociations(associations);
    expect(resolveVisualization(spectrum, panel)).toBe(view);
    installDeclarativeAssociations([]);
    const saved = graphDocumentFromEditor(editorGraphFromDocument(document));
    const reopened = parseGraphDocument(JSON.parse(JSON.stringify(saved)));
    const savedPanel = reopened.metadata.studio!.panels[0];
    expect(savedPanel).toEqual(panel);
    if (savedPanel.kind === 'control') throw Error('Expected a visualization panel');
    expect(planPanel({
      panel: savedPanel, nodeBlockTypeId: spectrum, bindingTransport: 'websocket', producerStream: stream,
    }, new Set())).toHaveProperty('unavailable');
    expect(toGrctrlContentSubmission(reopened)).toEqual(original);
    installDeclarativeAssociations(associations);
    expect(resolveVisualization(spectrum, savedPanel)).toBe(view);
  });

  it.each<StreamContract>([
    { ...http, transport: 'http_snapshot' },
    { ...websocket, wire: 'json' },
    { ...websocket, payloadFormat: 'org.example.other.v1' },
    { ...websocket, payloadFormat: 'series-window-json-v1' },
  ])('rejects an incompatible built-in contract %j', async contract => {
    expect(await loadWidget([contract])).toMatchObject({
      associations: [], errors: [expect.stringContaining('Unsupported Studio producer contract')],
    });
  });

  it('keeps ordered Studio audio outside the snapshot module host', async () => {
    const audio = producers.audio;
    expect((await loadWidget(audio.contracts, audio.blockTypes[0])).associations).toEqual([]);
    expect((await loadWidget([websocket], audio.blockTypes[0])).associations).toEqual([]);
  });
});
