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
    metadata: { name: 'ports', studioVariables: [{ id: 'count', name: 'n', binding: { kind: 'literal', value } }] },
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
