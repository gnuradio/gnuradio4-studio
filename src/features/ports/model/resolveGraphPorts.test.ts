import { describe, expect, it } from 'vitest';
import { mapBlockDetailsDto } from '../../../lib/api/block-details';
import { blockDetailsDtoSchema } from '../../../lib/dto/block-details';
import { blockListResponseDtoSchema } from '../../../lib/dto/blocks';
import { deserializeDocumentText, serializeEditorSnapshot } from '../../document-file/document-serialization';
import { editorGraphFromDocument } from '../../graph-document/model/toEditor';
import type { EditorSnapshot } from '../../graph-tabs/store/graphTabsStore';
import { resolveGraphVariables } from '../../variables/model/resolveGraphVariables';
import { resolveGraphPorts } from './resolveGraphPorts';

const collection = {
  name: 'in', cardinality_kind: 'dynamic', count_source: 'setting', size_parameter: 'width',
  current_port_count: 0, max_port_count: 32,
};
const dto = {
  id: 'test', name: 'Test', inputs: [collection], outputs: [collection],
  parameters: [{ name: 'width', type: 'int', default: 0 }],
};
const details = mapBlockDetailsDto(blockDetailsDtoSchema.parse(dto));

function snapshot(value: number): EditorSnapshot {
  return {
    metadata: { name: 'ports', studioPanels: [], studioVariables: [{ id: 'count', name: 'n', binding: { kind: 'literal', value } }] },
    nodes: ['source', 'sink'].map((instanceId) => ({
      instanceId, displayName: instanceId, blockTypeId: dto.id, position: { x: 0, y: 0 },
      parameters: { width: { bindingKind: 'expression', value: 'n + 0' } },
    })),
    edges: [{ id: 'wire', sourceInstanceId: 'source', targetInstanceId: 'sink', sourcePort: 'in#23', targetPort: 'in#23' }],
  };
}

function render(graph: EditorSnapshot) {
  const { document } = serializeEditorSnapshot(graph);
  const resolved = resolveGraphVariables(document);
  return resolveGraphPorts(graph.nodes, graph.edges, new Map([[dto.id, details]]), resolved.parametersByNodeId);
}

describe('catalog to editor ports', () => {
  it('normalizes known, future and absent count sources for list and detail', () => {
    expect(blockListResponseDtoSchema.parse([dto])).toMatchObject([{ inputs: [{ count_source: 'setting' }] }]);
    expect(details.inputPorts[0]).toMatchObject({ countSource: 'setting', sizeParameter: 'width' });
    const future = blockDetailsDtoSchema.parse({ ...dto, inputs: [
      { ...collection, count_source: 'future' }, { ...collection, count_source: undefined },
    ] });
    expect(mapBlockDetailsDto(future).inputPorts.map((p) => p.countSource)).toEqual(['unknown', undefined]);
  });

  it('keeps saved endpoints nonconnectable until the catalog confirms the count', () => {
    const graph = snapshot(32);
    const { document } = serializeEditorSnapshot(graph);
    const { parametersByNodeId } = resolveGraphVariables(document);
    const pending = resolveGraphPorts(graph.nodes, graph.edges, new Map(), parametersByNodeId);
    expect(pending.get('sink')!.inputs).toMatchObject([{ portId: 'in#23', connectable: false }]);

    const missingSource = mapBlockDetailsDto(blockDetailsDtoSchema.parse({
      ...dto, inputs: [{ ...collection, count_source: undefined }],
    }));
    const unresolved = resolveGraphPorts(graph.nodes, graph.edges, new Map([[dto.id, missingSource]]), parametersByNodeId);
    expect(unresolved.get('sink')!.inputs).toMatchObject([
      { inference: 'collapsed', connectable: false },
      { portId: 'in#23', inference: 'invalid', connectable: false },
    ]);
    expect(render(graph).get('sink')!.inputs.find((p) => p.portId === 'in#23')?.connectable).toBe(true);
  });

  it('uses predictions only for omitted bindings and keeps explicit zero', () => {
    const graph = snapshot(0);
    graph.nodes[0].parameters = {};
    graph.nodes[1].parameters = { width: { bindingKind: 'literal', value: '0' } };
    const block = mapBlockDetailsDto(blockDetailsDtoSchema.parse({
      ...dto, inputs: [{ ...collection, current_port_count: undefined, expected_port_count: 3 }],
      parameters: [{ name: 'width', type: 'int', default: null }],
    }));
    const ports = resolveGraphPorts(graph.nodes, [], new Map([[dto.id, block]]), {});
    expect(ports.get('source')!.inputs.map(port => port.portId)).toEqual(['in#0', 'in#1', 'in#2']);
    expect(ports.get('sink')!.inputs).toEqual([]);
    expect(graph.nodes[0].parameters).toEqual({});
  });

  it('resolves the declaration-only catalog owner without guessing from names', () => {
    const graph = snapshot(0);
    graph.nodes[0].parameters = {};
    const block = mapBlockDetailsDto(blockDetailsDtoSchema.parse({
      ...dto, inputs: [{ name: 'in', cardinality_kind: 'dynamic', size_parameter: 'width' }],
      parameters: [{ name: 'width', type: 'int', default: 2 }],
    }));
    const ports = resolveGraphPorts(graph.nodes, [], new Map([[dto.id, block]]), {});
    expect(ports.get('source')!.inputs.map(port => port.portId)).toEqual(['in#0', 'in#1']);
  });

  it('rejects a configured count outside the declared choices without falling back', () => {
    const graph = snapshot(3);
    graph.nodes[0].parameters = { width: { bindingKind: 'literal', value: '3' } };
    const block = mapBlockDetailsDto(blockDetailsDtoSchema.parse({
      ...dto, inputs: [{ ...collection, expected_port_count: 2 }],
      parameters: [{ name: 'width', type: 'int', default: 2, one_of: [0, 2, 4] }],
    }));
    const ports = resolveGraphPorts(graph.nodes, [], new Map([[dto.id, block]]), {});
    expect(ports.get('source')!.inputs).toMatchObject([{ inference: 'collapsed', connectable: false }]);
  });

  it('uses a declared default when the binding is omitted', () => {
    const graph = snapshot(0);
    graph.nodes[0].parameters = {};
    const block = mapBlockDetailsDto(blockDetailsDtoSchema.parse({
      ...dto, inputs: [{ ...collection }],
      parameters: [{ name: 'width', type: 'int', default: 4 }],
    }));
    const ports = resolveGraphPorts(graph.nodes, [], new Map([[dto.id, block]]), {});
    expect(ports.get('source')!.inputs).toHaveLength(4);
    expect(ports.get('sink')!.inputs[0].connectable).toBe(false);
  });

  it('keeps saved edges visible and revalidates index 23 as the count changes', () => {
    for (const count of [0, 32, 1, 32]) {
      const graph = snapshot(count);
      const saved = serializeEditorSnapshot(graph).content;
      const reopened = editorGraphFromDocument(deserializeDocumentText(saved).document);
      const ports = render(reopened);
      const inputs = ports.get('sink')!.inputs;
      const outputs = ports.get('source')!.outputs;
      for (const side of [inputs, outputs]) {
        const connected = side.find((p) => p.portId === 'in#23');
        expect(connected).toMatchObject({
          handleId: 'handle_in_23_23', connectable: count === 32,
          inference: count === 32 ? 'authoritative' : 'invalid',
        });
        expect(side.filter((p) => p.connectable)).toHaveLength(count === 32 ? 17 : count);
        if (count === 32) {
          expect(side[17]).toMatchObject({ displayLabel: 'in (+15 of 32)', connectable: false, semanticPortCount: 32 });
        }
      }
      expect(ports.get('source')!.inputs.some((p) => p.portId === 'in#23')).toBe(false);
      expect(reopened.edges).toEqual(graph.edges);
    }
  });

  it('keeps an unresolved expression distinct from an omitted zero default and recovers', () => {
    const graph = snapshot(3);
    graph.edges = [];
    const params = graph.nodes[0].parameters;
    params.width.value = 'missing * 2';
    expect(render(graph).get('source')!.inputs).toMatchObject([{ connectable: false, inference: 'collapsed' }]);
    params.width.value = 'n * 2';
    expect(render(graph).get('source')!.inputs).toHaveLength(6);
    delete params.width;
    expect(render(graph).get('source')!.inputs).toEqual([]);
  });
});

describe('versioned port declarations', () => {
  const fixed = {
    name: 'in', type: 'uint32', schema_version: 1, cardinality_kind: 'fixed', collection_kind: 'fixed',
    fixed_extent: 1, port_kind: 'stream', is_optional: false, is_synchronous: false,
  };

  function resolve(input: object) {
    const block = mapBlockDetailsDto(blockDetailsDtoSchema.parse({ ...dto, inputs: [input] }));
    return resolveGraphPorts(snapshot(32).nodes, [], new Map([[dto.id, block]]), {}).get('sink')!.inputs;
  }

  it.each(['input', 'output'] as const)('keeps a conflicting %s on its declared side and disables it', direction => {
    const graph = snapshot(0);
    const other = direction === 'input' ? 'output' : 'input';
    const side = [
      { ...fixed, direction: other },
      { ...fixed, name: 'valid', direction },
    ];
    const block = mapBlockDetailsDto(blockDetailsDtoSchema.parse({
      ...dto, inputs: direction === 'input' ? side : [], outputs: direction === 'output' ? side : [],
    }));
    const ports = resolveGraphPorts(graph.nodes, [], new Map([[dto.id, block]]), {}).get('sink')!;
    expect(ports[direction === 'input' ? 'inputs' : 'outputs']).toMatchObject([
      { direction, inference: 'collapsed', connectable: false },
      { direction, portId: 'valid#0', connectable: true },
    ]);
    expect(ports[direction === 'input' ? 'outputs' : 'inputs']).toEqual([]);
  });

  it('keeps a single bare, indexes a fixed array of one, and renders no handles for zero', () => {
    const single = { ...fixed, collection_kind: 'single', fixed_extent: undefined };
    expect(resolve({ name: 'in', cardinality_kind: 'fixed', fixed_extent: 1 })).toMatchObject([{ portId: 'in#0' }]);
    expect(resolve({ name: 'in', cardinality_kind: 'fixed', fixed_extent: 0 })).toEqual([]);
    expect(resolve(single)).toMatchObject([{ portId: 'in', connectable: true }]);
    expect(resolve(fixed)).toMatchObject([{
      portId: 'in#0', handleId: 'handle_in_23_0', cardinalityKind: 'fixed', collectionKind: 'fixed',
      fixedExtent: 1, isOptional: false, isSynchronous: false, portKind: 'stream', typeName: 'uint32',
    }]);
    const zero = { ...fixed, fixed_extent: 0 };
    expect(blockListResponseDtoSchema.parse([{ ...dto, inputs: [zero] }])).toMatchObject([{ inputs: [zero] }]);
    expect(resolve(zero)).toEqual([]);
    expect(resolve({ ...fixed, fixed_extent: 3 }).map(p => p.portId))
      .toEqual(['in#0', 'in#1', 'in#2']);
  });

  it('uses observed single ports and snapshot counts when no structural declaration is available', () => {
    expect(resolve({ name: 'in' })).toMatchObject([{ connectable: false }]);
    expect(resolve({ name: 'in', cardinality_kind: 'fixed' })).toMatchObject([{ portId: 'in' }]);
    expect(resolve({ ...collection, count_source: 'snapshot', current_port_count: 1 }))
      .toMatchObject([{ portId: 'in#0', inference: 'snapshot' }]);
  });

  it.each([
    { schema_version: 2 }, { schema_version: undefined }, { schema_version: '1' },
    { fixed_extent: undefined }, { fixed_extent: null }, { fixed_extent: -1 }, { fixed_extent: 0.5 }, { fixed_extent: '0' },
    { fixed_extent: Number.MAX_SAFE_INTEGER + 1 }, { collection_kind: 'single' }, { collection_kind: 'other' },
    { cardinality_kind: 'dynamic' }, { is_optional: 'false' }, { port_kind: 'unknown' },
    { is_synchronous: undefined },
  ])('keeps an unsupported or malformed declaration nonconnectable (%j)', (override) => {
    const ports = resolve({ ...fixed, ...override });
    expect(ports).toMatchObject([{ connectable: false, inference: 'collapsed' }]);
    expect(ports[0].portId).toBeUndefined();
  });

  it('preserves indexed connections, overflow and invalid endpoints independently of settings', () => {
    const graph = snapshot(0);
    const saved = serializeEditorSnapshot(graph).content;
    const reopened = editorGraphFromDocument(deserializeDocumentText(saved).document);
    for (const extent of [32, 1, 0, 32]) {
      const port = { ...fixed, fixed_extent: extent };
      const block = mapBlockDetailsDto(blockDetailsDtoSchema.parse({ ...dto, inputs: [port], outputs: [port] }));
      const ports = resolveGraphPorts(reopened.nodes, reopened.edges, new Map([[dto.id, block]]), {});
      for (const side of [ports.get('source')!.outputs, ports.get('sink')!.inputs]) {
        expect(side.find(p => p.portId === 'in#23')).toMatchObject({
          connectable: extent === 32, inference: extent === 32 ? 'authoritative' : 'invalid',
        });
        expect(side.filter(p => p.connectable)).toHaveLength(extent === 32 ? 17 : extent);
        if (extent === 32) expect(side[side.length - 1].displayLabel).toBe('in (+15 of 32)');
      }
      expect(reopened.edges).toEqual(graph.edges);
    }
  });
});
