import type { SessionRecord } from '../../../lib/api/sessionsApi';
import type { WorkspacePanelViewModel } from '../../workspace/workspace-view';
import { resolveCurrentSessionStudioBindingView } from '../../runtime-session/model/runtime-binding-resolution';
import { streamSource } from '../../runtime-session/model/stream-identity';

export function rebindDisplay(entries: WorkspacePanelViewModel[], session: SessionRecord): WorkspacePanelViewModel[] {
  return entries.map(entry => {
    const { panel, nodeBlockTypeId, bindingParameters } = entry;
    if (panel.kind === 'control') {
      if (session.state === 'running') return entry;
      return { ...entry, controlWidgets: entry.controlWidgets?.map(widget => ({
        ...widget, runtimeSessionId: null, state: 'stopped' as const, reason: 'Session is not running.',
      })) };
    }
    if (panel.bindings && entry.graph) return { ...entry, graph: { ...entry.graph, session } };
    const binding = resolveCurrentSessionStudioBindingView({
      nodeInstanceId: panel.nodeId, blockTypeId: nodeBlockTypeId ?? '',
      parameterValues: bindingParameters ?? {}, stream: entry.producerStream, session,
    });
    return {
      ...entry, source: streamSource(session, panel.nodeId, binding),
      bindingStatus: binding.status, bindingEndpoint: binding.endpoint, bindingSessionId: session.id,
      bindingTransport: binding.transport, bindingReason: binding.reason,
      bindingUpdateMs: binding.updateMs, bindingSampleRate: binding.sampleRate,
      bindingBufferMs: binding.bufferMs, bindingChannels: binding.channels,
    };
  });
}
