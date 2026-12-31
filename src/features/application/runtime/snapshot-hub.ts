import { reduceRows } from '../plotting/runtime/waterfall-rows';
import type { PlotImageFrame } from '../plotting/model/types';
import { resolveRuntimeHttpFetchUrl } from '../../../lib/api/runtime-http-fetch';
import { describeWebSocketTransport, resolveWebSocketUrl } from '../../../lib/api/websocket-url';
import { getSession } from '../../../lib/api/sessionsApi';
import { executionKey, validStreamRoute, type StreamSource } from '../../runtime-session/model/stream-identity';
import { snapshotByteLimit, SnapshotSizeError } from '../../runtime-session/model/snapshot-limits';
export { MAX_FRAME_BYTES } from '../../runtime-session/model/snapshot-limits';

export const DEFAULT_SERIES_POLL_MS = 500;

export function normalizeSeriesPollMs(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_SERIES_POLL_MS;
  }
  return Math.max(100, Math.round(value));
}

type Data = ArrayBuffer | string;
export type SnapshotFrame = {
  waterfall?: PlotImageFrame;
  execution: string;
  received: number;
  replacements: number;
  signal: AbortSignal;
  receivedAt: number;
  dropped: number;
  data: Data;
  json(): unknown;
  reportSequence(sequence: number): void;
};
type Packet = Pick<SnapshotFrame, 'receivedAt' | 'data' | 'json' | 'waterfall'>;
type State = 'connecting' | 'open' | 'retrying' | 'error';
type Listener = {
  frame: (frame: SnapshotFrame) => void | Promise<void>;
  status?: (state: State, message?: string) => void;
  error?: (error: unknown) => void;
};
type Consumer = {
  listener: Listener;
  controller: AbortController;
  busy: boolean;
  pending?: Packet;
  lastSequence?: number;
  lastDeliveredDrops?: number;
  delivered: number;
  dropped: number;
  gaps: number;
  errors: number;
};
type Timer = ReturnType<typeof setTimeout>;

// Share parsed JSON across trusted built-ins. Freeze containers once so one
// consumer cannot silently alter another's input.
function immutableJson(value: unknown, depth = 0): unknown {
  if (!value || typeof value !== 'object') return value;
  if (depth > 64) throw new Error('Snapshot JSON exceeds 64 levels.');
  if (Array.isArray(value)) {
    for (const child of value) {
      if (child && typeof child === 'object') immutableJson(child, depth + 1);
    }
  } else {
    for (const child of Object.values(value)) immutableJson(child, depth + 1);
  }
  return Object.freeze(value);
}

function checkWebSocketSize(data: Data, format: string) {
  const limit = snapshotByteLimit(format, typeof data === 'string');
  // At most three UTF-8 bytes per UTF-16 code unit. Avoid allocating a
  // second copy of every JSON matrix just to check the transport budget.
  const tooLarge = typeof data === 'string'
    ? data.length > limit || (data.length * 3 > limit && new TextEncoder().encode(data).byteLength > limit)
    : data.byteLength > limit;
  if (tooLarge) throw new SnapshotSizeError(format, limit);
}

function packet(data: Data): Packet {
  let parsed: unknown;
  return {
    data, receivedAt: Date.now(),
    json() {
      if (parsed === undefined) {
        const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
        parsed = immutableJson(JSON.parse(text));
      }
      return parsed;
    },
  };
}

async function readBody(response: Response, format: string): Promise<Data> {
  const mediaType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  const binary = mediaType === 'application/octet-stream';
  const limit = snapshotByteLimit(format, mediaType === 'application/json');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Empty snapshot response.');
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      void reader.cancel().catch(() => {});
      throw new SnapshotSizeError(format, limit);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return binary ? bytes.buffer : new TextDecoder().decode(bytes);
}

function cancelFrames(c: Consumer) {
  c.pending = undefined;
  c.controller.abort();
}

function failed(c: Consumer, error: unknown) {
  if (c.controller.signal.aborted) return;
  c.errors++;
  try { c.listener.error?.(error); } catch { /* A broken listener cannot interrupt fan-out. */ }
}

class Upstream {
  readonly consumers = new Set<Consumer>();
  private socket?: WebSocket;
  private request?: AbortController;
  private timer?: Timer;
  private deadline?: Timer;
  private retry = 0;
  private state: State = 'connecting';
  private message?: string;
  private once?: Packet;
  private reconnects = 0;
  private received = 0;

  constructor(private source: StreamSource) {}

  diagnostics() {
    return {
      ...this.source, state: this.state, received: this.received,
      sockets: Number(Boolean(this.socket)), requests: Number(Boolean(this.request)),
      pollTimers: Number(this.timer !== undefined && !this.retry),
      retryTimers: Number(this.timer !== undefined && !!this.retry),
      consumers: Array.from(this.consumers, c => ({
        busy: c.busy, pending: Number(Boolean(c.pending)), delivered: c.delivered,
        dropped: c.dropped, sequenceGaps: c.gaps, errors: c.errors,
      })),
    };
  }

  add(listener: Listener) {
    const c: Consumer = { controller: new AbortController(), listener, busy: false,
      delivered: 0, dropped: 0, errors: 0, gaps: 0 };
    this.consumers.add(c);
    this.notify(c);
    if (this.once) this.offer(c, this.once);
    return () => {
      this.consumers.delete(c);
      cancelFrames(c);
    };
  }

  private notify(c: Consumer) {
    try { c.listener.status?.(this.state, this.message); } catch (error) { failed(c, error); }
  }

  private status(state: State, message?: string) {
    if (state === this.state && this.message === message) return;
    this.state = state;
    this.message = message;
    for (const c of this.consumers) this.notify(c);
  }

  private rejectOversizedFrame(error: SnapshotSizeError) {
    // An earlier frame awaiting paint must not overwrite the terminal error.
    for (const c of this.consumers) cancelFrames(c);
    this.status('error', error.message);
  }

  private offer(c: Consumer, next: Packet) {
    if (c.pending) c.dropped++;
    c.pending = next;
    if (c.busy) return;
    c.busy = true;
    // No listener runs inline with transport ingress. One pending slot per consumer.
    const { signal } = c.controller;
    queueMicrotask(async () => {
      while (c.pending && !signal.aborted) {
        const current = c.pending;
        c.pending = undefined;
        try {
          const data = current.data;
          c.delivered++;
          const dropped = c.dropped - (c.lastDeliveredDrops ?? 0);
          c.lastDeliveredDrops = c.dropped;
          await c.listener.frame({
            ...current, dropped, received: this.received, replacements: c.dropped, execution: this.source.execution, signal,
            data: typeof data === 'string' || current.waterfall ? data : data.slice(0),
            reportSequence(sequence) {
              if (!Number.isSafeInteger(sequence) || signal.aborted) return;
              if (c.lastSequence !== undefined) c.gaps += Math.max(0, sequence - c.lastSequence - 1);
              c.lastSequence = sequence;
            },
          });
        } catch (error) { failed(c, error); }
      }
      if (!signal.aborted) c.busy = false;
    });
  }

  private publish(data: Data) {
    const next = packet(data);
    if (this.source.format === 'waterfall-rows-binary-v1') {
      if (typeof data === 'string') throw Error('Expected binary waterfall rows.');
      next.waterfall = reduceRows(this.once?.waterfall, data, this.reconnects);
      this.once = next;
    }
    this.retry = 0;
    this.status('open');
    this.received++;
    if (this.source.transport === 'http_snapshot') this.once = next;
    for (const c of this.consumers) this.offer(c, next);
  }

  private schedule(ms: number) {
    if (!this.consumers.size) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.retry && !this.source.legacy) void this.revalidate();
      else this.connect();
    }, ms);
  }

  private reconnect(reason: string) {
    if (this.once?.waterfall) {
      this.once = undefined;
      this.reconnects++;
      for (const c of this.consumers) {
        cancelFrames(c);
        c.controller = new AbortController();
        c.busy = false;
      }
    }
    if (!this.consumers.size) return;
    if (++this.retry > 8) {
      this.status('error', reason);
      return;
    }
    this.status('retrying', reason);
    this.schedule(Math.min(5000, 250 * 2 ** (this.retry - 1) * (0.9 + Math.random() * 0.2)));
  }

  private async revalidate() {
    const request = new AbortController();
    this.request = request;
    this.deadline = setTimeout(() => request.abort(), 5000);
    try {
      const session = await getSession(this.source.sessionId, request.signal);
      if (this.request !== request) return;
      request.signal.throwIfAborted();
      const stream = session.streams?.find(row => row.id === this.source.streamId);
      if (session.state !== 'running' || executionKey(session) !== this.source.execution ||
          !stream?.ready || stream.blockInstanceName !== this.source.nodeId ||
          session.streams?.some(row => row !== stream && (row.id === stream.id || row.blockInstanceName === this.source.nodeId)) ||
          stream.transport !== this.source.transport ||
          stream.payloadFormat !== this.source.format || '/api' + stream.path !== this.source.endpoint) {
        this.status('error', 'Runtime stream changed. Waiting for a new binding.');
        return;
      }
    } catch (error) {
      if (this.request === request) this.reconnect(String(error));
      return;
    } finally {
      clearTimeout(this.deadline);
      if (this.request === request) this.request = undefined;
    }
    this.connect();
  }

  private async poll() {
    const request = new AbortController();
    this.request = request;
    this.deadline = setTimeout(() => request.abort(), 10000);
    try {
      const response = await fetch(resolveRuntimeHttpFetchUrl(this.source.endpoint, import.meta.env.DEV), {
        signal: request.signal, cache: 'no-store', headers: { Accept: 'application/json, application/octet-stream, text/plain' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await readBody(response, this.source.format);
      if (this.request !== request) return;
      request.signal.throwIfAborted();
      this.publish(data);
      if (this.source.transport === 'http_poll') this.schedule(normalizeSeriesPollMs(this.source.updateMs));
    } catch (error) {
      if (this.request !== request) return;
      if (error instanceof SnapshotSizeError) this.rejectOversizedFrame(error);
      else this.reconnect(String(error));
    } finally {
      clearTimeout(this.deadline);
      if (this.request === request) this.request = undefined;
    }
  }

  connect() {
    if (!this.consumers.size) return;
    if (this.source.transport !== 'websocket') {
      void this.poll();
      return;
    }
    try {
      const socket = new WebSocket(resolveWebSocketUrl(this.source.endpoint));
      socket.binaryType = 'arraybuffer';
      this.socket = socket;
      socket.onopen = () => { if (this.socket === socket) this.status('open'); };
      socket.onmessage = event => {
        if (this.socket !== socket) return;
        try {
          if (typeof event.data !== 'string' && !(event.data instanceof ArrayBuffer)) throw new Error('Unexpected frame type.');
          checkWebSocketSize(event.data, this.source.format);
          this.publish(event.data);
        } catch (error) {
          this.closeSocket();
          if (error instanceof SnapshotSizeError) this.rejectOversizedFrame(error);
          else if (this.source.format === 'waterfall-rows-binary-v1') this.reconnect(String(error));
          else this.status('error', String(error));
        }
      };
      socket.onerror = () => { if (this.socket === socket) socket.close(); };
      socket.onclose = () => {
        if (this.socket !== socket) return;
        this.socket = undefined;
        this.reconnect('WebSocket disconnected.');
      };
    } catch (error) {
      const { routingLabel } = describeWebSocketTransport(this.source.endpoint);
      this.reconnect(routingLabel + ' websocket setup failed: ' + String(error));
    }
  }

  private closeSocket() {
    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
    }
  }

  dispose() {
    this.closeSocket();
    this.request?.abort();
    this.request = undefined;
    clearTimeout(this.deadline);
    clearTimeout(this.timer);
    this.timer = undefined;
    this.once = undefined;
    for (const c of this.consumers) cancelFrames(c);
    this.consumers.clear();
  }
}

export class SnapshotHub {
  private sources = new Map<string, Upstream>();

  subscribe(source: StreamSource, listener: Listener) {
    const { execution, sessionId, streamId, endpoint, transport, format, legacy } = source;
    if (!execution || !sessionId || !source.nodeId || !streamId || !endpoint || !format ||
        (!legacy && (!endpoint.startsWith('/api/') || !validStreamRoute(sessionId, streamId, transport, endpoint.slice(4))))) {
      throw new Error('Invalid snapshot binding.');
    }
    const key = JSON.stringify([execution, sessionId, streamId, transport, endpoint, format, legacy]);
    let upstream = this.sources.get(key);
    if (!upstream) {
      const created = new Upstream(source);
      this.sources.set(key, created);
      upstream = created;
      queueMicrotask(() => created.connect());
    }
    if (upstream.consumers.size >= 32) throw new Error('Too many consumers for this stream.');
    const release = upstream.add(listener);
    return () => {
      release();
      if (!upstream.consumers.size && this.sources.get(key) === upstream) {
        this.sources.delete(key);
        upstream.dispose();
      }
    };
  }

  diagnostics() {
    return Array.from(this.sources.values(), source => source.diagnostics());
  }

  dispose() {
    for (const source of this.sources.values()) source.dispose();
    this.sources.clear();
  }
}

export const snapshots = new SnapshotHub();
