import { resolveWebSocketUrl } from '../../../lib/api/websocket-url';
import { getSession } from '../../../lib/api/sessionsApi';
import { executionKey } from '../../runtime-session/model/stream-identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamSource } from '../../runtime-session/model/stream-identity';
import { MAX_FRAME_BYTES, SnapshotHub, type SnapshotFrame } from './snapshot-hub';

const base: StreamSource = {
  execution: 'server/session/run', sessionId: 's', nodeId: 'fft', streamId: 'fft', transport: 'websocket',
  endpoint: '/api/sessions/s/streams/fft/ws', format: 'dataset-xy-json-v1', legacy: false,
};
const http: StreamSource = { ...base, transport: 'http_poll', endpoint: '/api/sessions/s/streams/fft/http', updateMs: 100 };
const sockets: Socket[] = [];
class Socket {
  onmessage?: (event: { data: unknown }) => void;
  onclose?: () => void;
  close = vi.fn();
  constructor() { sockets.push(this); }
}
const drain = () => vi.advanceTimersByTimeAsync(0);
const hub = new SnapshotHub();

beforeEach(() => {
  sockets.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Socket);
});
afterEach(() => {
  hub.dispose();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('snapshot delivery', () => {
  it('normalizes http endpoints to websocket urls', () => {
    expect(resolveWebSocketUrl('http://127.0.0.1:18080/snapshot')).toBe(
      'ws://127.0.0.1:18080/snapshot',
    );
    expect(resolveWebSocketUrl('https://example.com/snapshot')).toBe(
      'wss://example.com/snapshot',
    );
    expect(resolveWebSocketUrl('ws://127.0.0.1:18080/snapshot')).toBe(
      'ws://127.0.0.1:18080/snapshot',
    );
    expect(
      resolveWebSocketUrl('/api/sessions/sess_1/streams/stream_1/ws', {
        browserLocation: { protocol: 'http:', host: '127.0.0.1:5173' },
      }),
    ).toBe('ws://127.0.0.1:5173/api/sessions/sess_1/streams/stream_1/ws');
  });

  it('does not rewrite app-owned websocket routes to the backend origin outside a browser context', () => {
    expect(resolveWebSocketUrl('/api/sessions/sess_1/streams/stream_1/ws')).toBe(
      '/api/sessions/sess_1/streams/stream_1/ws',
    );
  });

  it('isolates binary buffers across consumers and releases only the final reference', async () => {
    hub.subscribe(base, { frame: vi.fn() })(); // StrictMode setup / cleanup
    const a = hub.subscribe(base, { frame: f => { new Uint8Array(f.data as ArrayBuffer)[0] = 9; } });
    const received: number[] = [];
    const b = hub.subscribe(base, { frame: f => { received.push(new Uint8Array(f.data as ArrayBuffer)[0]); } });
    await drain();
    expect(sockets).toHaveLength(1);
    sockets[0].onmessage!({ data: new Uint8Array([5]).buffer });
    await drain();
    a();
    a();
    expect(sockets[0].close).not.toHaveBeenCalled();
    sockets[0].onmessage!({ data: new Uint8Array([6]).buffer });
    await drain();
    expect(received).toEqual([5, 6]);
    b();
    expect(sockets[0].close).toHaveBeenCalledTimes(1);
    expect(hub.diagnostics()).toEqual([]);
  });

  it('bounds a blocked consumer, counts local drops separately and isolates failures', async () => {
    let unblock!: () => void;
    const block = new Promise<void>(resolve => { unblock = resolve; });
    const slow: number[] = [];
    const fast = vi.fn();
    hub.subscribe(base, { frame: async frame => {
      const seq = Number(frame.data);
      frame.reportSequence(seq);
      slow.push(seq);
      await block;
    } });
    hub.subscribe(base, { frame: fast });
    hub.subscribe(base, { frame() { throw Error('decoder failure'); }, error() { throw Error('handler failure'); } });
    await drain();
    for (let i = 0; i < 100; i++) {
      sockets[0].onmessage!({ data: String(i) });
      await drain();
    }
    expect(fast).toHaveBeenCalledTimes(100);
    expect(hub.diagnostics()[0].consumers).toMatchObject([
      { pending: 1, busy: true, dropped: 98 }, { pending: 0, dropped: 0 }, { errors: 100 },
    ]);
    unblock();
    await drain();
    expect(slow).toEqual([0, 99]);
    expect(hub.diagnostics()[0].consumers[0].sequenceGaps).toBe(98);
  });

  it('isolates executions, ignores obsolete socket callbacks and cancels retry timers', async () => {
    const received: SnapshotFrame[] = [];
    const first = hub.subscribe(base, { frame: f => { received.push(f); } });
    const second = hub.subscribe({ ...base, execution: 'new' }, { frame: f => { received.push(f); } });
    await drain();
    expect(sockets).toHaveLength(2);
    const late = sockets[0].onmessage!;
    late({ data: 'queued' });
    first();
    late({ data: 'obsolete' });
    sockets[1].onmessage!({ data: '{"x":1}' });
    await drain();
    expect(received.map(f => f.execution)).toEqual(['new']);
    expect(received[0].json()).toEqual({ x: 1 });
    sockets[1].onclose!();
    expect(hub.diagnostics()[0]).toMatchObject({ state: 'retrying', retryTimers: 1 });
    second();
    expect(received[0].signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(sockets).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shares one sequential HTTP poller, aborts on release and ignores a late body after restart', async () => {
    let resolve!: (response: Response) => void;
    const fetch = vi.fn().mockImplementationOnce(() => new Promise<Response>(r => { resolve = r; }))
      .mockImplementation(() => Promise.resolve(Response.json({ value: 2 })));
    vi.stubGlobal('fetch', fetch);
    const values: unknown[] = [];
    const listener = { frame: (f: SnapshotFrame) => { values.push(f.json()); } };
    const a = hub.subscribe(http, listener);
    const b = hub.subscribe(http, listener);
    await vi.advanceTimersByTimeAsync(500);
    expect(fetch).toHaveBeenCalledTimes(1);
    a();
    b();
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    const next = { ...http, execution: 'new' };
    const c = hub.subscribe(next, listener);
    const d = hub.subscribe(next, listener);
    resolve(Response.json({ value: 1 }));
    await drain();
    expect(values).toEqual([{ value: 2 }, { value: 2 }]);
    expect(hub.diagnostics()[0].pollTimers).toBe(1);
    c();
    await vi.advanceTimersByTimeAsync(110);
    expect(values).toHaveLength(3);
    expect(fetch).toHaveBeenCalledTimes(3);
    d();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shares a one-shot snapshot with late joiners until final release', async () => {
    const fetch = vi.fn(async () => new Response('plain text'));
    vi.stubGlobal('fetch', fetch);
    const frame = vi.fn();
    const source = { ...http, transport: 'http_snapshot' as const };
    hub.subscribe(source, { frame });
    await drain();
    hub.subscribe(source, { frame });
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(frame).toHaveBeenCalledTimes(2);
    expect(frame.mock.calls[1][0].data).toBe('plain text');
  });

  describe.each(['http_poll', 'http_snapshot'] as const)('%s media types', transport => {
    it.each([
      ['application/octet-stream', true],
      ['Application/Octet-Stream', true],
      ['Application/Octet-Stream ; charset=utf-8', true],
      ['application/octet-stream-extra', false],
    ])('classifies %s and preserves the payload', async (contentType, binary) => {
      const bytes = new Uint8Array([0xff, 0x01]);
      vi.stubGlobal('fetch', vi.fn(async () => new Response(bytes, { headers: { 'Content-Type': contentType } })));
      const frame = vi.fn<(frame: SnapshotFrame) => void>();
      hub.subscribe({ ...http, transport }, { frame });
      await drain();
      expect(frame).toHaveBeenCalledOnce();
      const data = frame.mock.calls[0][0].data;
      if (binary) {
        expect(data).toBeInstanceOf(ArrayBuffer);
        expect(new Uint8Array(data as ArrayBuffer)).toEqual(bytes);
      } else {
        expect(data).toBe(new TextDecoder().decode(bytes));
      }
    });
  });

  it('counts UTF-8 bytes near the transport limit', async () => {
    const frame = vi.fn();
    hub.subscribe(base, { frame });
    await drain();
    sockets[0].onmessage!({ data: '€'.repeat(Math.floor(MAX_FRAME_BYTES / 3) + 1) });
    await drain();
    expect(frame).not.toHaveBeenCalled();
    expect(hub.diagnostics()[0].state).toBe('error');
  });

  it('rejects wrong session routes and oversized messages before decoding', async () => {
    const frame = vi.fn();
    expect(() => hub.subscribe({ ...base, sessionId: 'wrong' }, { frame })).toThrow();
    hub.subscribe(base, { frame });
    await drain();
    sockets[0].onmessage!({ data: new ArrayBuffer(MAX_FRAME_BYTES + 1) });
    await drain();
    expect(frame).not.toHaveBeenCalled();
    expect(hub.diagnostics()[0]).toMatchObject({ sockets: 0, state: 'error', retryTimers: 0 });
  });

  it('revalidates identity on retry, then refuses a new execution at the same URL', async () => {
    const dto = {
      id: 's', name: 'demo', created_at: 'date', updated_at: '', state: 'running', last_error: null,
      server_instance_id: 'server', execution_id: 'run1', completion_reason: null,
      streams: [{ id: 'fft', block_instance_name: 'fft', transport: 'websocket', ready: true,
        payload_format: base.format, path: base.endpoint.slice(4) }],
    };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(dto)));
    const session = await getSession(dto.id);
    expect(session).toMatchObject({ serverInstanceId: 'server', executionId: 'run1' });
    const values: unknown[] = [];
    hub.subscribe({ ...base, execution: executionKey(session) }, { frame: f => { values.push(f.json()); } });
    await drain();
    sockets[0].onclose!();
    await vi.advanceTimersByTimeAsync(350);
    sockets[1].onmessage!({ data: '{"values":[1,2]}' });
    await drain();
    expect(values).toEqual([{ values: [1, 2] }]);
    expect(Object.isFrozen((values[0] as { values: number[] }).values)).toBe(true);
    dto.execution_id = 'run2';
    sockets[1].onclose!();
    await vi.advanceTimersByTimeAsync(350);
    expect(sockets).toHaveLength(2);
    expect(hub.diagnostics()[0]).toMatchObject({ state: 'error', sockets: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([false, true])('reports the routing kind on setup failure, legacy=%s', async legacy => {
    vi.stubGlobal('WebSocket', class { constructor() { throw Error('upgrade failed'); } });
    const status = vi.fn();
    const endpoint = legacy ? 'ws://localhost/fft' : base.endpoint;
    hub.subscribe({ ...base, endpoint, legacy }, { frame: vi.fn(), status });
    await drain();
    expect(status).toHaveBeenCalledWith('retrying', expect.stringContaining(legacy ? 'legacy-direct' : 'app-api'));
  });
});
