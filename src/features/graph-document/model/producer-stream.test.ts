import { describe, expect, it } from 'vitest';
import { useEditorStore } from '../../graph-editor/store/editorStore';
import { toGrctrlContentSubmission } from '../../runtime-submission/model/toGrctrlPayload';
import { graphDocumentFromEditor } from './fromEditor';
import { parseGraphDocument } from './schema';
import { editorGraphFromDocument } from './toEditor';
import type { GraphDocument } from './types';

const spectrum = 'gr::studio::StudioPowerSpectrumSink<float32>';
function spectrumDocument(): GraphDocument {
  return {
    format: 'gr4-studio.graph', version: 2,
    metadata: { name: 'spectrum', studio: { panels: [{
      id: 'spectrum', nodeId: 'fft', kind: 'series2d', visualizationId: 'builtin.spectrum',
      visible: true, previewOnCanvas: false,
    }] } },
    graph: { nodes: [{
      id: 'fft', blockType: spectrum, position: { x: 0, y: 0 },
      parameters: { transport: { kind: 'literal', value: 'websocket' } },
      stream: { contracts: [
        { transport: 'http_poll', payloadFormat: 'dataset-xy-json-v1', wire: 'json' },
        { transport: 'websocket', payloadFormat: 'dataset-xy-json-v1', wire: 'binary' },
      ] },
    }], edges: [] },
  };
}

function reopen(input: unknown) {
  const editor = editorGraphFromDocument(parseGraphDocument(input));
  return parseGraphDocument(JSON.parse(JSON.stringify(graphDocumentFromEditor(editor))));
}

const submit = (doc: GraphDocument) => toGrctrlContentSubmission(doc).content;

describe('independent producer declarations and panels', () => {
  it('keeps a producer executable after removing its last panel', () => {
    const doc = spectrumDocument();
    const before = submit(doc);
    expect(before).toContain('payload_format: dataset-xy-json-v1');
    doc.metadata.studio!.panels = [];
    expect(reopen(doc).metadata.studio!.panels).toEqual([]);
    delete doc.metadata.studio;
    const after = reopen(doc);
    expect(after.metadata.studio?.panels).toEqual([]);
    expect(submit(after)).toBe(before);
  });

  it('rejects a missing declaration or conflicting explicit payload format', () => {
    const doc = spectrumDocument();
    const node = doc.graph.nodes[0];
    node.parameters.payload_format = { kind: 'literal', value: 'dataset-xy-json-v1' };
    expect(submit(reopen(doc))).toContain('payload_format: dataset-xy-json-v1');
    node.parameters.payload_format.value = 'different';
    expect(() => submit(reopen(doc))).toThrow(/conflicts with the saved stream contract/);
    delete node.stream;
    expect(reopen(doc).graph.nodes[0].stream).toBeUndefined();
    expect(() => submit(reopen(doc))).toThrow(/No saved stream declaration/);
  });

  it('rejects a saved wire or payload format that a Studio producer does not publish', () => {
    const doc = spectrumDocument();
    const contract = doc.graph.nodes[0].stream!.contracts[1];
    for (const patch of [{ wire: 'json' as const }, { payloadFormat: 'org.example.spectrum.v1' }]) {
      doc.graph.nodes[0].stream!.contracts[1] = { ...contract, ...patch };
      expect(() => submit(reopen(doc))).toThrow(/does not match .*StudioPowerSpectrumSink/);
    }
  });

  it('keeps panel identities, unknown widget configuration and layout independent of YAML', () => {
    const doc = spectrumDocument();
    const before = submit(doc);
    const panel = doc.metadata.studio!.panels[0];
    const panels = [
      { ...panel, id: 'hidden', visible: false },
      { ...panel, id: 'visible', plotStyle: { palette: { kind: 'custom', colors: ['#123456'] } } },
      { ...panel, id: 'missing', kind: 'visualization', visualizationId: 'org.example.fft/view',
        bindingId: 'org.example.fft/binding', configVersion: 42, config: { bins: [1, 3] } },
    ];
    const root = { kind: 'split', direction: 'row', sizes: [1, 2, 3],
      children: ['missing', 'visible', 'hidden'].map(panelId => ({ kind: 'pane', panelId })) };
    const opened = reopen({ ...doc, metadata: { name: 'spectrum', studio: { panels, layout: { version: 2, root } } } });
    expect(opened.metadata.studio?.panels).toEqual(panels);
    expect(opened.metadata.studio?.layout?.root).toEqual(root);
    expect(reopen(opened)).toEqual(opened);
    const store = useEditorStore.getState();
    store.replaceGraph(editorGraphFromDocument(opened));
    store.removeNode('fft');
    const removed = reopen(graphDocumentFromEditor(store.getGraphSnapshot()));
    expect(removed.metadata.studio?.panels).toEqual(panels);
    expect(removed.metadata.studio?.layout?.root).toEqual(root);
    expect(removed.metadata.studio?.layout?.activePanelId).toBeUndefined();
    expect(submit(opened)).toBe(before);
  });

  it('rejects duplicate panel identities and missing visualization IDs', () => {
    const doc = spectrumDocument();
    const panel = doc.metadata.studio!.panels[0];
    expect(() => reopen({ ...doc, metadata: { name: 'test', studio: { panels: [panel, panel] } } }))
      .toThrow(/unique, non-reserved IDs/);
    expect(() => reopen({ ...doc, metadata: { name: 'test', studio: { panels: [{ ...panel, visualizationId: undefined }] } } }))
      .toThrow(/visualizationId/);
  });

  it('selects the saved format using the resolved transport even without an installed association', () => {
    const doc = spectrumDocument();
    const node = doc.graph.nodes[0];
    node.blockType = 'other::FFT<float32>';
    node.stream!.contracts[1].payloadFormat = 'custom-binary-v2';
    const mode = { kind: 'literal' as const, value: 'websocket' };
    node.parameters.transport = mode;
    node.parameters.sample_rate = { kind: 'expression', expr: 'rate * 2' };
    doc.metadata.studio!.variables = [{ id: 'v', name: 'rate', binding: { kind: 'literal', value: 24000 } }];
    expect(submit(reopen(doc))).toContain('sample_rate: 48000');
    expect(submit(reopen(doc))).toContain('payload_format: custom-binary-v2');
    mode.value = 'http_poll';
    expect(submit(reopen(doc))).toContain('payload_format: dataset-xy-json-v1');
    mode.value = 'http_snapshot';
    expect(() => submit(reopen(doc))).toThrow(/No saved stream contract/);
    node.executionMode = 'disabled';
    expect(submit(reopen(doc))).not.toContain('payload_format');
  });

  it('copies producer settings with a fresh name, stream identity and panel, even after a collision', () => {
    const doc = spectrumDocument();
    doc.graph.nodes[0].parameters.stream_id = { kind: 'literal', value: 'fft-copy' };
    const store = useEditorStore.getState();
    store.replaceGraph(editorGraphFromDocument(doc));
    store.copyNodesToClipboard(['fft']);
    store.pasteClipboard();
    const copy = graphDocumentFromEditor(store.getGraphSnapshot());
    const [first, second] = copy.graph.nodes;
    expect(second.id).toBe('fft-copy-2');
    expect(second.stream).toEqual(first.stream);
    expect(second.stream).not.toBe(first.stream);
    expect(second.parameters.stream_id).toEqual({ kind: 'literal', value: second.id });
    expect(submit(copy).match(/payload_format: dataset-xy-json-v1/g)).toHaveLength(2);
    const [original, added] = copy.metadata.studio!.panels;
    expect(added.nodeId).toBe(second.id);
    expect(added.id).not.toBe(original.id);
    expect(reopen(copy).metadata.studio!.panels).toEqual([original, added]);
  });
});
