import type { SessionRecord } from '../../../lib/api/sessionsApi';
import type { WorkspacePanelViewModel } from '../../workspace/workspace-view';
import { resolveCurrentSessionStudioBindingView } from '../../runtime-session/model/runtime-binding-resolution';
import { executionKey, streamSource } from '../../runtime-session/model/stream-identity';

// Telemetry can follow a restart. A launch never authorizes a different run.
export function displayWriteExecution(session: SessionRecord | undefined, launchExecution?: string) {
  return session?.state === 'running' && session.executionId && executionKey(session) === launchExecution
    ? launchExecution : undefined;
}

export function rebindDisplay(entries: WorkspacePanelViewModel[], session: SessionRecord,
  launchExecution?: string): WorkspacePanelViewModel[] {
  return entries.map(entry => {
    const { panel, nodeBlockTypeId, bindingParameters } = entry;
    if (panel.kind === 'control') {
      if (displayWriteExecution(session, launchExecution)) return entry;
      const running = session.state === 'running';
      return { ...entry, controlWidgets: entry.controlWidgets?.map(widget => ({
        ...widget, runtimeSessionId: null, state: running ? 'stale' as const : 'stopped' as const,
        reason: running ? 'Reopen the display for the current execution.' : 'Session is not running.',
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
