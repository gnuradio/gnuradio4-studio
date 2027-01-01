import { panelChoices } from './control-panel-builder';
import { appendPanelControls, createEmptyControlPanelSpec } from '../control-panels/control-panel-authoring';
import { afterEach, describe, expect, it } from 'vitest';
import type { BindingGraph } from '../application/runtime/named-bindings';
import type { EditorGraphNode } from '../graph-editor/model/types';
import { defaultStream, producers } from '../graph-editor/runtime/producer-contracts';
import { availableExtensions, matchesInstrument, unsavedSources, canBindPanel, controlFields, editorOwners, editorPanel, graphEditors, graphSinks, visualizationSources } from './library-sources';
import { blockEditors, installPanelExtensions, panelExtensions, type ExtensionDefinition } from './model/panel-extensions';
import { createEditorNode } from '../graph-editor/model/nodeFactory';
import { instrumentLabel, sinkInstanceLabel } from './model/panel-titles';
import { visualizationLibrary } from './model/visualization-registry';

const gain = { name: 'gain', label: 'Gain', mutable: true, readOnly: false, valueType: 'float32', valueKind: 'scalar' } as const;
const node = { id: 'input', type: 'example::Gain', values: {}, parameters: [gain] };
const editor: ExtensionDefinition = {
  key: 'org.example.tools/gain', id: 'gain', title: 'Gain', entry: 'gain.mjs', configVersion: 1,
  sha256: 'a'.repeat(64), url: 'gain.mjs', blockTypes: [node.type],
  bindings: { gain: { kind: 'parameter', access: 'write', self: 'gain', type: 'float32' },
    meter: { kind: 'measurement', format: 'scalar-status-json-v1', optional: true } },
};
const draft: EditorGraphNode = {
  instanceId: 'input', blockTypeId: node.type, displayName: 'Input', position: { x: 0, y: 0 },
  parameters: { gain: { value: '1', bindingKind: 'literal' }, enabled: { value: 'true', bindingKind: 'literal' } },
};

afterEach(() => installPanelExtensions([]));

describe('Design instrument library', () => {
  it('separates editors and applications and checks every required owner field', () => {
    const app = { ...editor, key: 'org.example.tools/rack', id: 'rack', blockTypes: undefined, bindings: {} };
    installPanelExtensions([app, editor]);
    expect(blockEditors()).toEqual([editor]);
    expect(panelExtensions()).toEqual([app]);
    const graph: BindingGraph = { variables: [], nodes: [
      node, { ...node, id: 'output' }, { ...node, id: 'other', type: 'other::Gain' },
      { ...node, id: 'locked', parameters: [{ ...gain, readOnly: true }] },
      { ...node, id: 'missing', parameters: [] },
    ] };
    expect(editorOwners(graph, editor).map(n => n.id)).toEqual(['input', 'output']);
  });

  it('offers only self-bound block instances and reuses a saved editor with optional targets', () => {
    const other = { ...editor, key: 'org.example.tools/external', bindings: {
      ...editor.bindings, meter: { kind: 'measurement' as const, format: 'scalar-status-json-v1' },
    } };
    installPanelExtensions([editor, other]);
    const graph: BindingGraph = { variables: [], nodes: [
      node, { ...node, id: 'output' }, { ...node, id: 'other', type: 'other::Gain' },
      { ...node, id: 'missing', parameters: [] },
    ] };
    const saved = editorPanel([], editor, 'input', { meter: { kind: 'measurement', nodeId: 'meters' } });
    const matches = graphEditors(graph, [{ ...saved, id: 'hidden', visible: false }, saved], p => p.visible);
    expect(matches.map(row => row.node.id)).toEqual(['input', 'output']);
    expect(matches[0].panel).toBe(saved);
    expect(matches[1].panel).toBeUndefined();
    expect(editorPanel([saved], matches[1].view, matches[1].node.id)).toMatchObject({
      nodeId: 'output', visualizationId: editor.key, bindings: {},
    });
  });

  it('offers controls for authored, compatible writable settings', () => {
    const graph: BindingGraph = { variables: [], nodes: [{ ...node, parameters: [
      gain, { ...gain, name: 'enabled', valueType: 'bool' }, { ...gain, name: 'unauthored' },
    ] }] };
    expect(controlFields(graph, [draft], 'slider').map(f => f.parameter.name)).toEqual(['gain']);
    expect(controlFields(graph, [draft], 'boolean').map(f => f.parameter.name)).toEqual(['enabled']);
    expect(controlFields({ ...graph, nodes: [{ ...node, parameters: [{ ...gain, mutable: false }] }] },
      [draft], 'number')).toEqual([]);
  });

  it('omits panels without a compatible source for every required binding', () => {
    const graph = { nodes: [node], variables: [] };
    const app: ExtensionDefinition = { ...editor, blockTypes: undefined, bindings: {
      level: { kind: 'parameter' as const, access: 'write' as const, type: 'float32' },
      analysis: { kind: 'measurement' as const, format: 'scalar-status-json-v1' },
    } };
    expect(canBindPanel(graph, app)).toBe(false);
    const optional = { ...app, bindings: { ...app.bindings, analysis: { ...app.bindings.analysis, optional: true } } };
    expect(canBindPanel(graph, optional)).toBe(true);
    expect(canBindPanel({ nodes: [], variables: [] }, optional)).toBe(false);
  });

  it('builds one named panel across sources and offers only remaining writable controls when extending it', () => {
    const graph: BindingGraph = {
      nodes: [{ ...node, parameters: [gain, { ...gain, name: 'enabled', valueType: 'bool' }] }],
      variables: [{ name: 'pitch', id: 'v', value: 440, writable: true }, { name: 'locked', id: 'x', value: 0, writable: false }],
    };
    const choices = panelChoices(graph, [draft]);
    expect(choices.map(row => row.source)).toEqual(['input · gain', 'input · enabled', 'Variable · pitch']);
    expect(choices[0].kinds).toContain('slider');
    expect(choices[1].widget.inputKind).toBe('boolean');
    const empty = createEmptyControlPanelSpec({ panelId: 'controls', title: 'Level' });
    const [panel] = appendPanelControls([empty], empty.id, [choices[0].widget, choices[2].widget]);
    if (panel.kind !== 'control') throw Error('Expected control panel');
    expect(panelChoices(graph, [draft], panel)).toEqual([choices[1]]);
    const [updated] = appendPanelControls([panel], panel.id, [choices[1].widget]);
    if (updated.kind !== 'control') throw Error('Expected control panel');
    expect(updated.title).toBe('Level');
    expect(updated.widgets.slice(0, 2)).toEqual(panel.widgets);
    expect(new Set(updated.widgets.map(row => row.id)).size).toBe(3);
    expect(panelChoices(graph, [draft], updated)).toEqual([]);
  });

  it('distinguishes same-type catalog sinks without changing custom names or binding IDs', () => {
    const blockTypeId = producers.scalar.blockTypes[0];
    const first = createEditorNode({ blockTypeId, displayName: 'Meter' }, 9, draft.position);
    const panel = { id: 'a', nodeId: first.instanceId, kind: 'scalar' as const, title: 'StudioScalarSink',
      visible: true, previewOnCanvas: false, visualizationId: 'builtin.scalar' };
    expect(instrumentLabel(panel, blockTypeId)).toBe('#9 · StudioScalarSink');
    expect(sinkInstanceLabel(first.instanceId, blockTypeId)).toBe(instrumentLabel(panel, blockTypeId));
    expect(instrumentLabel({ ...panel, title: 'Level' }, blockTypeId)).toBe('Level');
    expect(sinkInstanceLabel('meters', blockTypeId)).toBe('meters');
    expect(panel.nodeId).toBe('gr__studio__StudioScalarSink_float32__9');
  });

  it('discovers panel-free sinks and only links direct views by exact node identity', () => {
    const blockTypeId = producers.scalar.blockTypes[0];
    const source = { ...draft, blockTypeId, instanceId: 'meters', stream: defaultStream(blockTypeId) };
    const second = { ...source, instanceId: 'other' };
    const input = { nodes: [draft, source, second], details: new Map(), transportFor: () => 'http_poll' };
    const editorPanel = { id: 'rack', kind: 'visualization' as const, nodeId: '', visualizationId: 'tools/rack',
      visible: true, previewOnCanvas: false, bindings: { meters: { kind: 'measurement' as const, nodeId: 'meters' } } };
    const scalar = { id: 'off', kind: 'scalar' as const, nodeId: 'other', visualizationId: 'builtin.scalar',
      visible: false, previewOnCanvas: false };
    const entries = graphSinks(input, [editorPanel, { ...editorPanel, id: 'self', nodeId: 'meters' },
      { id: 'controls', nodeId: 'meters', kind: 'control', visible: true, widgets: [] },
      scalar, { ...scalar, id: 'on', visible: true }]);
    expect(entries.map(s => s.node.instanceId)).toEqual(['meters', 'other']);
    expect(entries[0].panels).toEqual([]);
    expect(entries[0].quickView?.visualizationId).toBe('builtin.scalar');
    expect(entries[1].panels.map(p => p.id)).toEqual(['off', 'on']);
    expect(graphSinks({ ...input, transportFor: () => 'http_snapshot' }, [])[0].choices).toEqual([]);
  });

  it('uses the spectrum persistence preference and requires setup for missing contracts', () => {
    const blockTypeId = producers.spectrum.blockTypes[0];
    const node: EditorGraphNode = { ...draft, blockTypeId, parameters: { persistence: { value: 'true', bindingKind: 'literal' } } };
    const [sink] = graphSinks({ nodes: [node], details: new Map(), transportFor: () => 'websocket' }, []);
    expect(sink.quickView?.visualizationId).toBe('builtin.phosphor');
    expect(sink.node.stream).toBeUndefined();
  });

  it('keeps a single library entry across compatible types and filters by the saved wire contract', () => {
    const blockTypeId = producers.scalar.blockTypes[0];
    const stream = defaultStream(blockTypeId);
    const source = { ...draft, blockTypeId, stream };
    const details = new Map([[blockTypeId, { blockTypeId, displayName: 'Meter', inputPorts: [], outputPorts: [], parameters: [] }]]);
    const props = { nodes: [source], details, transportFor: () => 'websocket', onAddContract() {} };
    expect([...visualizationLibrary().keys()].filter(id => id === 'builtin.scalar')).toHaveLength(1);
    expect(visualizationSources(props, 'builtin.scalar')).toHaveLength(1);
    expect(visualizationSources(props, 'builtin.spectrum')).toHaveLength(0);
    const mismatched = { ...source, stream: { contracts: producers.scalar.contracts.map(c => ({ ...c, wire: 'binary' as const })) } };
    expect(visualizationSources({ ...props, nodes: [mismatched] }, 'builtin.scalar')).toHaveLength(0);
    expect(visualizationSources({ ...props, nodes: [mismatched] })).toHaveLength(1);
  });
});

it('only offers unsaved editor owners and applications, independent of placement and title', () => {
  const app = { ...editor, key: 'pkg/app', blockTypes: undefined, bindings: {} };
  installPanelExtensions([editor, app]);
  const graph = { nodes: [node, { ...node, id: 'output' }], variables: [] };
  const saved = { ...editorPanel([], editor, 'input'), title: 'Level', visible: false };
  const rack = editorPanel([saved], app, '');
  expect(availableExtensions(graph, []).map(e => e.nodeId)).toEqual(['input', 'output', '']);
  expect(availableExtensions(graph, [saved, rack])).toMatchObject([{ nodeId: 'output', automatic: true }]);
  expect(matchesInstrument('  Gain   INPUT ', saved.title, saved.nodeId, editor.title)).toBe(true);
  expect(matchesInstrument('output', saved.title, saved.nodeId)).toBe(false);
});

it('prefers configured streams and suppresses only the exact saved visualization', () => {
  const blockTypeId = producers.spectrum.blockTypes[0];
  const source = { ...draft, blockTypeId, instanceId: 'rf', stream: defaultStream(blockTypeId) };
  const props = { nodes: [{ ...source, instanceId: 'missing', stream: undefined }, source],
    details: new Map(), transportFor: () => 'websocket', onAddContract() {} };
  const saved = { id: 'plot', kind: 'series2d' as const, visible: false, nodeId: 'rf',
    visualizationId: 'builtin.spectrum', previewOnCanvas: false };
  expect(unsavedSources(props, 'builtin.spectrum', []).map(p => p.node.instanceId)).toEqual(['rf', 'missing']);
  expect(unsavedSources(props, 'builtin.spectrum', [saved]).map(p => p.node.instanceId)).toEqual(['missing']);
  expect(unsavedSources(props, 'builtin.phosphor', [saved])).toHaveLength(2);
});
