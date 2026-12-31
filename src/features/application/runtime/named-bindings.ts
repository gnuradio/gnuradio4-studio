import { runtimeWriteRestriction } from '../../inspector/runtime-settings-model';
import type { BlockParameterMeta } from '../../../lib/api/block-details';
import type { BindingDeclaration } from '../../../../sdk/extension';
import type { SessionRecord } from '../../../lib/api/sessionsApi';
import type { ProducerStream } from '../../graph-editor/runtime/producer-contracts';
import type { SavedPanelBinding } from '../../graph-document/model/studio-workspace';
import { resolveCurrentSessionStudioBindingView } from '../../runtime-session/model/runtime-binding-resolution';
import { streamSource } from '../../runtime-session/model/stream-identity';

export type BindingNode = {
  id: string;
  type: string;
  expressions?: string[];
  parameters: readonly BlockParameterMeta[];
  values: Record<string, string>;
  stream?: ProducerStream;
};
export type BindingVariable = {
  id: string; name: string; value?: string | boolean | number | null; writable: boolean;
};
export type BindingGraph = {
  nodes: readonly BindingNode[];
  variables: readonly BindingVariable[];
  session?: SessionRecord | null;
  // Local only. Read-only previews never grant graph write authority.
  draft?: {
    readOnly?: boolean;
    current(node: BindingNode): boolean;
    read(node: BindingNode, name: string): import('../../../../sdk/index').Json | undefined;
    apply(node: BindingNode, values: Record<string, import('../../../../sdk/index').Json>): void;
  };
};

const reserved = new Set([
  'name', 'unique_name', 'alias', 'transport', 'endpoint', 'stream', 'stream_id', 'payload_format', 'topic', 'compute_domain',
  'binary_snapshot', 'incremental_rows', 'input_chunk_size', 'output_chunk_size', 'stride', 'disconnect_on_done', 'ui_constraints',
  '__proto__', 'constructor', 'prototype',
]);

export function resolveParameter(node: BindingNode, spec: Extract<BindingDeclaration, { kind: 'parameter' }>,
  parameterName: string, draft: boolean) {
  const field = node.parameters.find(meta => meta.name === parameterName && !reserved.has(meta.name));
  if (field && (!spec.type || field.valueType === spec.type) &&
      (!spec.declaredType || field.declaredType === spec.declaredType) &&
      (!spec.unit || !field.unit || spec.unit === field.unit) &&
      (spec.access === 'read' || field.mutable && !field.readOnly)) {
    return { kind: 'parameter' as const, node, field, writable: spec.access === 'write' &&
        !node.expressions?.includes(field.name) && (draft || !runtimeWriteRestriction(field)) };
  }
}

export function resolveBinding(graph: BindingGraph, spec: BindingDeclaration, saved?: SavedPanelBinding, self?: string) {
  const target = spec.kind === 'measurement' && spec.self
    ? { kind: 'measurement' as const, nodeId: self }
    : spec.kind === 'parameter' && spec.self
    ? { kind: 'parameter' as const, nodeId: self, name: spec.self } : saved;
  if (!target || target.kind !== spec.kind) return;
  if (target.kind === 'variable' && spec.kind === 'variable') {
    const variable = graph.variables.find(row => row.id === target.variableId);
    if (variable && variable.value != null && (!spec.type || typeof variable.value === spec.type) &&
        (spec.access === 'read' || variable.writable)) return { kind: 'variable' as const, variable };
    return;
  }
  if (target.kind === 'variable') return;
  const node = graph.nodes.find(row => row.id === target.nodeId);
  if (!node) return;
  if (target.kind === 'parameter' && spec.kind === 'parameter') {
    return resolveParameter(node, spec, target.name, !!graph.draft);
  }
  if (target.kind === 'measurement' && spec.kind === 'measurement') {
    if (spec.sources && !spec.sources.some(source => node.type === source.blockType &&
        Object.entries(source.settings ?? {}).every(([key, value]) =>
          node.parameters.some(field => field.name === key) && node.values[key] === value))) return;
    const contract = node.stream?.contracts.find(row =>
      row.payloadFormat === spec.format && row.transport === node.values.transport);
    if (!contract || spec.format === 'waterfall-rows-binary-v1' || spec.format.startsWith('audio-')) return;
    const view = resolveCurrentSessionStudioBindingView({
      blockTypeId: node.type, nodeInstanceId: node.id, parameterValues: node.values, stream: node.stream, session: graph.session,
    });
    const source = streamSource(graph.session, node.id, view);
    if (source && (source.format !== contract.payloadFormat || source.transport !== contract.transport)) return;
    return { kind: 'measurement' as const, nodeId: node.id, format: spec.format, source: source?.legacy ? undefined : source, wire: contract.wire };
  }
}

export type ResolvedTarget = NonNullable<ReturnType<typeof resolveBinding>>;

export function remapTargets(targets: Record<string, SavedPanelBinding>, from: string, to: string) {
  return Object.fromEntries(Object.entries(targets).map(([name, target]) => {
    if (target.kind === 'variable' || target.nodeId !== from) return [name, target];
    return [name, { ...target, nodeId: to }];
  }));
}
