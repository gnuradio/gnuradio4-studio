import type { BlockDetails } from '../../../lib/api/block-details';
import type { EditorGraphEdge, EditorGraphNode } from '../../graph-editor/model/types';
import type { ResolvedGraphVariables } from '../../variables/model/resolveGraphVariables';
import { resolveRenderedPorts, toReactFlowHandleId } from './resolveRenderedPorts';
import type { PortDirection, RenderedPort, ResolveRenderedPortsResult, SchemaPort } from './types';

type Connections = Record<PortDirection, Set<string>>;

function connectedPortIds(edges: EditorGraphEdge[]) {
  const byNode = new Map<string, Connections>();
  function add(nodeId: string, direction: PortDirection, portId?: string) {
    if (!portId) return;
    let ids = byNode.get(nodeId);
    if (!ids) {
      ids = { input: new Set(), output: new Set() };
      byNode.set(nodeId, ids);
    }
    ids[direction].add(portId);
  }
  for (const edge of edges) {
    add(edge.sourceInstanceId, 'output', edge.sourcePort);
    add(edge.targetInstanceId, 'input', edge.targetPort);
  }
  return byNode;
}

// Keep a saved edge attached even if a count shrinks or its expression fails.
// Until metadata arrives, the saved ID can anchor its edge but cannot accept new ones.
function retainConnections(
  ports: RenderedPort[],
  ids: ReadonlySet<string>,
  direction: PortDirection,
  hasDetails: boolean,
) {
  const visible = new Set(ports.map((port) => port.portId));
  for (const id of ids) {
    if (visible.has(id)) continue;
    ports.push({
      key: `${direction}:${id}:fallback`,
      direction,
      displayLabel: hasDetails ? `${id} · invalid` : id,
      portId: id,
      handleId: toReactFlowHandleId(id),
      sourceSchemaName: id,
      cardinalityKind: 'fixed',
      inference: hasDetails ? 'invalid' : 'pending',
      connectable: false,
    });
  }
}

export function resolveGraphPorts(
  nodes: EditorGraphNode[],
  edges: EditorGraphEdge[],
  detailsByType: ReadonlyMap<string, BlockDetails>,
  parametersByNodeId: ResolvedGraphVariables['parametersByNodeId'],
): Map<string, ResolveRenderedPortsResult> {
  const connections = connectedPortIds(edges);
  const byNode = new Map<string, ResolveRenderedPortsResult>();
  for (const node of nodes) {
    const details = detailsByType.get(node.blockTypeId);
    const connected = connections.get(node.instanceId);
    const schemaPorts: SchemaPort[] = [];
    if (details) {
      for (const port of [...details.inputPorts, ...details.outputPorts]) {
        if (port.direction === 'unknown') continue;
        schemaPorts.push({ ...port, direction: port.direction, typeName: port.valueType });
      }
    }
    const resolved = parametersByNodeId[node.instanceId];
    const parameterValues = Object.fromEntries(Object.entries(node.parameters).map(([key, draft]) => {
      if (draft.bindingKind === 'literal') return [key, draft.value];
      const binding = resolved?.[key];
      return [key, binding?.state === 'resolved' ? String(binding.value) : ''];
    }));
    // Only omitted bindings inherit the declared setting default.
    for (const port of schemaPorts) {
      const key = port.sizeParameter;
      if (port.countSource !== 'setting' || !key) continue;
      const owner = details?.parameters.find((parameter) => parameter.name === key);
      port.countChoices = owner?.oneOf;
      if (Object.prototype.hasOwnProperty.call(parameterValues, key)) continue;
      const value = port.expectedPortCount?.toString() ?? owner?.defaultValue;
      if (value !== undefined) parameterValues[key] = value;
    }
    const ports = resolveRenderedPorts({ schemaPorts, parameterValues, connectedPortIds: connected });
    if (connected) {
      retainConnections(ports.inputs, connected.input, 'input', Boolean(details));
      retainConnections(ports.outputs, connected.output, 'output', Boolean(details));
    }
    byNode.set(node.instanceId, ports);
  }
  return byNode;
}
