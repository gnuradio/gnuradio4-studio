import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseGraphDocument } from '../../graph-document/model/schema';
import { installPanelExtensions, type ExtensionDefinition } from '../../workspace/model/panel-extensions';
import { extensionManifest } from '../../../../sdk/extension-manifest';
import { planPanel } from '../panel-plan';
import { extensionControl } from './extension-controls';
import { remapTargets, resolveBinding, type BindingGraph } from './named-bindings';

const graph: BindingGraph = {
  nodes: [{ id: 'a', type: 'test::Tone', values: {}, parameters: [
    { name: 'gain', label: 'Gain', valueKind: 'scalar', valueType: 'float32', mutable: true, readOnly: false },
  ] }],
  variables: [{ id: 'var1', name: 'rate', value: 48000, writable: true }],
};
const manifest = {
  schemaVersion: 3, studioApi: { major: 1, minMinor: 4 }, id: 'org.example.tools', version: '1.0.0',
  panels: [{ id: 'tone', title: 'Tone', blockTypes: ['test::Tone'], configVersion: 1, entry: 'tone.mjs', bindings: {
    gain: { kind: 'parameter', self: 'gain', access: 'write', type: 'float32' },
    rate: { kind: 'variable', type: 'number', access: 'write' },
    input: { kind: 'measurement', optional: true, format: 'series-window-json-v1' },
  } }],
};
const view: ExtensionDefinition = {
  ...extensionManifest.parse(manifest).panels[0], key: 'org.example.tools/tone', sha256: 'a'.repeat(64), url: 'tone.mjs',
};
const panel = {
  id: 'one', kind: 'visualization' as const, nodeId: 'a', visualizationId: view.key, visible: true, previewOnCanvas: false,
  bindings: { rate: { kind: 'variable' as const, variableId: 'var1' } }, config: { scale: 42 },
};

afterEach(() => installPanelExtensions([]));

describe('named extensions', () => {
  it('requires an exact editor owner and API 1.5 for an owned measurement', () => {
    const owned = { kind: 'measurement', self: true, format: 'scalar-status-json-v1' } as const;
    const view = { ...manifest.panels[0], bindings: { level: owned } };
    expect(extensionManifest.safeParse({ ...manifest, panels: [view] }).success).toBe(false);
    const next = { ...manifest, studioApi: { major: 1, minMinor: 5 } };
    expect(extensionManifest.safeParse({ ...next, panels: [view] }).success).toBe(true);
    expect(extensionManifest.safeParse({ ...next, panels: [{ ...view, blockTypes: undefined }] }).success).toBe(false);
    expect(resolveBinding(graph, owned, undefined, 'a')).toBeUndefined();
  });

  it('accepts zero measurements and retains independent binding records across missing packages', () => {
    const doc = parseGraphDocument({
      format: 'gr4-studio.graph', version: 2, metadata: { name: 'Test', studio: { panels: [panel] } },
      graph: { nodes: [], edges: [] },
    });
    expect(parseGraphDocument(JSON.parse(JSON.stringify(doc))).metadata.studio?.panels[0]).toMatchObject(panel);
    expect(planPanel({ panel, graph }, new Set())).toHaveProperty('unavailable');
    installPanelExtensions([view]);
    expect(planPanel({ panel, graph }, new Set())).toMatchObject({
      rendererId: 'extension', targets: { gain: { node: { id: 'a' } }, rate: { variable: { id: 'var1' } } },
    });
    expect(planPanel({ panel: { ...panel, bindings: {} }, graph }, new Set())).toHaveProperty('unavailable');
    expect(planPanel({ panel, graph: { ...graph, nodes: [] } }, new Set())).toHaveProperty('unavailable');
  });

  it('rejects invalid self and remaps explicit references without retaining a deleted target', () => {
    expect(() => extensionManifest.parse({ ...manifest, panels: [{ ...manifest.panels[0], blockTypes: undefined }] })).toThrow();
    const input = { gain: { kind: 'parameter' as const, name: 'gain', nodeId: 'a' } };
    expect(remapTargets(input, 'a', 'b')).toEqual({ gain: { ...input.gain, nodeId: 'b' } });
    expect(remapTargets(input, 'a')).toEqual({});
    expect(resolveBinding(graph, { kind: 'parameter', type: 'bool', access: 'write' }, input.gain)).toBeUndefined();
    expect(resolveBinding(graph, { kind: 'measurement', format: 'unknown' }, { kind: 'measurement', nodeId: 'a' })).toBeUndefined();
  });

  it('rejects a read-only target and reports gesture expiration and disposal', async () => {
    const controller = new AbortController();
    const field = graph.nodes[0].parameters[0];
    const row = { kind: 'parameter' as const, name: field.name, nodeId: 'a' };
    const locked = { ...graph, nodes: [{ ...graph.nodes[0], parameters: [{ ...field, readOnly: true }] }] };
    expect(resolveBinding(locked, { kind: 'parameter', access: 'write' }, row)).toBeUndefined();
    const access = extensionControl({ kind: 'parameter', field, node: graph.nodes[0], writable: true }, {
      signal: controller.signal, current: () => false, writable: true, variable: () => undefined, updateVariable: vi.fn(),
    });
    const gesture = access.handle.gesture();
    await expect(gesture.finish(1)).rejects.toThrow();
    await expect(gesture.sample(2)).rejects.toThrow();
    controller.abort();
    expect(access.handle.state().stale).toBe(true);
  });

  it('delivers a retained variable update by ID when the owner resolves a command', async () => {
    const controller = new AbortController();
    let row = graph.variables[0];
    const observed = vi.fn();
    const handle = extensionControl({ kind: 'variable', variable: row }, {
      signal: controller.signal, current: () => true, writable: true, variable: () => row,
      updateVariable: (_, value) => { row = { ...row, value }; },
    });
    const unsubscribe = handle.handle.observe(observed);
    await handle.handle.write(88200);
    handle.update(true);
    expect(observed).toHaveBeenLastCalledWith(expect.objectContaining({ effective: 88200, unconfirmed: false }));
    unsubscribe();
    controller.abort();
  });

  it('uses a graph variable ID and stops delivering after destruction', async () => {
    const row = graph.variables[0];
    const lifetime = new AbortController();
    const change = vi.fn();
    const observer = vi.fn();
    const control = extensionControl({ kind: 'variable', variable: row }, {
      signal: lifetime.signal, current: () => true, writable: true, variable: () => row, updateVariable: change,
      constraints: { minimum: 8000, maximum: 192000, unit: 'Hz' },
    });
    control.handle.observe(observer);
    expect(control.handle.descriptor).toMatchObject({ unit: 'Hz', minimum: 8000 });
    await expect(control.handle.write(0)).rejects.toThrow(/range/);
    expect(change).not.toHaveBeenCalled();
    await control.handle.write(96000);
    expect(change).toHaveBeenCalledWith('rate', 96000);
    expect(control.handle.state().unconfirmed).toBe(true);
    lifetime.abort();
    await expect(control.handle.write(44100)).rejects.toThrow();
    expect(change).toHaveBeenCalledTimes(1);
  });
});
