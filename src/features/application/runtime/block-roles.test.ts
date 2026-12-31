import { afterEach, expect, it } from 'vitest';
import { resolveRoles, selectRole } from './block-roles';
import { resolveBinding, type BindingGraph } from './named-bindings';
import { planPanel } from '../panel-plan';
import { canBindPanel, compatibleChoices, editorPanel } from '../../workspace/library-sources';
import { installPanelExtensions, type ExtensionDefinition } from '../../workspace/model/panel-extensions';

const field = { name: 'gain', label: 'Gain', declaredType: 'float32', unit: 'dB',
  valueKind: 'scalar' as const, valueType: 'float', mutable: true, readOnly: false };
const amp = { id: 'a', type: 'radio::Amp', values: {}, parameters: [field, { ...field, name: 'trim' }] };
const graph: BindingGraph = { variables: [], nodes: [amp, { ...amp, id: 'b' },
  { ...amp, id: 'fake', type: 'other::Amp' }, { ...amp, id: 'partial', parameters: [field] }] };
const spec = { kind: 'parameter' as const, access: 'write' as const, declaredType: 'float32', unit: 'dB' };
const role = { title: 'Front end', blockTypes: [amp.type], parameters: { level: 'gain', offset: 'trim' } };
const view: ExtensionDefinition = { key: 'org.test.rf/tools', sha256: '', url: '', id: 'tools', title: 'RF',
  entry: 'rf.mjs', configVersion: 1, bindings: { level: spec, offset: spec }, roles: { front: role } };
afterEach(() => installPanelExtensions([]));

it('never chooses by order or by field name and never repairs a stale role implicitly', () => {
  installPanelExtensions([view]);
  const [front] = resolveRoles(graph, view, {});
  expect(front.candidates.map(n => n.id)).toEqual(['a', 'b']);
  expect(front.selected).toBeUndefined();
  const bindings = selectRole({}, role, 'b');
  expect(bindings).toEqual({ level: { kind: 'parameter', nodeId: 'b', name: 'gain' },
    offset: { kind: 'parameter', nodeId: 'b', name: 'trim' } });
  const panel = editorPanel([], view, '', bindings);
  expect(planPanel({ panel, graph }, new Set())).toHaveProperty('targets.offset.field.name', 'trim');
  const missing = { ...graph, nodes: [amp] };
  expect(planPanel({ panel, graph: missing }, new Set())).toHaveProperty('unavailable');
  expect(resolveRoles(missing, view, bindings)[0].selected).toBeUndefined();
  expect(panel.bindings).toEqual(bindings);
  for (const id of ['fake', 'partial', 'a']) {
    const split = { ...bindings, level: { kind: 'parameter' as const, nodeId: id, name: 'gain' } };
    expect(planPanel({ panel: { ...panel, bindings: split }, graph }, new Set())).toHaveProperty('unavailable');
  }
});

it('requires a complete block with the correct units, types and permissions, except for optional roles', () => {
  for (const change of [{ readOnly: true }, { unit: 'V' }, { declaredType: 'uint8' }]) {
    const wrong = { ...graph, nodes: [{ ...amp, parameters: [{ ...field, ...change }, amp.parameters[1]] }] };
    expect(canBindPanel(wrong, view)).toBe(false);
    expect(canBindPanel(wrong, { ...view, bindings: { level: { ...spec, optional: true },
      offset: { ...spec, optional: true } } })).toBe(true);
  }
  const expression = { ...graph, nodes: [{ ...amp, expressions: ['gain'] }] };
  expect(resolveBinding(expression, spec, selectRole({}, role, 'a').level)).toMatchObject({ writable: false });
});

it('excludes same-wire streams with the wrong schema, dimensions, units or channel order', () => {
  const format = 'scalar-status-json-v1';
  const settings = { channels: '2', labels: 'I,Q', units: 'V,V', schema: '2' };
  const source = { id: 'iq', type: 'radio::Probe', values: { ...settings, transport: 'http_poll' },
    parameters: Object.keys(settings).map(name => ({ ...field, name })),
    stream: { contracts: [{ payloadFormat: format, transport: 'http_poll' as const, wire: 'json' as const }] } };
  const slot = { kind: 'measurement' as const, format, sources: [{ blockType: source.type, settings }] };
  const nodes = [source, { ...source, id: 'wrong', type: 'other::Probe' },
    ...[{ channels: '1' }, { labels: 'Q,I' }, { units: 'A,A' }, { schema: '1' }].map((patch, i) =>
      ({ ...source, id: String(i), values: { ...source.values, ...patch } }))];
  expect(compatibleChoices({ ...graph, nodes }, slot).map(row => row.label)).toEqual(['iq']);
  expect(compatibleChoices({ ...graph, nodes }, { kind: 'measurement', format })).toHaveLength(nodes.length);
});
