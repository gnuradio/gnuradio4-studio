import type { ResolveRenderedPortsResult } from '../../ports/model/types';
import type { NodeExecutionMode } from '../../graph-document/model/types';

export const DEFAULT_NODE_EXECUTION_MODE: NodeExecutionMode = 'active';

export function getNodeExecutionMode(mode?: NodeExecutionMode): NodeExecutionMode {
  return mode ?? DEFAULT_NODE_EXECUTION_MODE;
}

export function isLinearBypassableBlock(ports?: ResolveRenderedPortsResult): boolean {
  return ports?.inputs.length === 1 && ports.inputs[0].connectable &&
    ports.outputs.length === 1 && ports.outputs[0].connectable;
}
