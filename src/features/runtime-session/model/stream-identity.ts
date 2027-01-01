import type { SessionRecord } from '../../../lib/api/sessionsApi';
import type { StudioBindingView } from '../../graph-editor/runtime/known-block-bindings';

export function sessionKey(session: SessionRecord) {
  return JSON.stringify([session.serverInstanceId, session.id, session.createdAt]);
}

export function executionKey(session: SessionRecord) {
  return JSON.stringify([sessionKey(session), session.executionId]);
}

export function validStreamRoute(session: string, stream: string, transport: string, path: string) {
  const safe = (id: string) => Boolean(id) && !/[\/\\?#%\s]/.test(id) && id !== '.' && id !== '..';
  return safe(session) && safe(stream) &&
    path === `/sessions/${session}/streams/${stream}/${transport === 'websocket' ? 'ws' : 'http'}`;
}

export type StreamSource = {
  execution: string;
  sessionId: string;
  streamId: string;
  nodeId: string;
  transport: 'websocket' | 'http_poll' | 'http_snapshot';
  endpoint: string;
  format: string;
  legacy: boolean;
  updateMs?: number;
};

export function streamSource(session: SessionRecord | null | undefined, nodeId: string,
  binding: StudioBindingView): StreamSource | undefined {
  const { transport, endpoint, payloadFormat, streamId, updateMs } = binding;
  if (session?.state !== 'running' || binding.status !== 'configured' || !endpoint || !payloadFormat ||
      (transport !== 'websocket' && transport !== 'http_poll' && transport !== 'http_snapshot')) return;
  if (session.streams && !streamId) return;
  return {
    execution: executionKey(session), sessionId: session.id, nodeId, streamId: streamId ?? nodeId,
    legacy: !streamId, format: payloadFormat, endpoint, transport, updateMs,
  };
}
