import { resolveWebSocketUrl } from '../../../lib/api/websocket-url';
import { getSession } from '../../../lib/api/sessionsApi';
import { executionKey } from '../../runtime-session/model/stream-identity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamSource } from '../../runtime-session/model/stream-identity';
import { MAX_FRAME_BYTES, snapshotByteLimit } from '../../runtime-session/model/snapshot-limits';
import { SnapshotHub, type SnapshotFrame } from './snapshot-hub';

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
  vi.unstubAllEnvs();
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

  describe('waterfall JSON snapshots', () => {
    const format = 'waterfall-spectrum-json-v1';
    const setting = 'VITE_STUDIO_WATERFALL_JSON_MAX_MIB';

    it.each([undefined, '16', '24', '64', '32MiB', '32.0'])('keeps the default for %s', value => {
      vi.stubEnv(setting, value);
      expect(snapshotByteLimit(format, true)).toBe(16 * 1024 * 1024);
    });

    const actionable = (value?: string) => expect.stringMatching(new RegExp(`${value ?? '16'} MiB.*time_span.*binary WebSocket`));

    it.each([base, http])('keeps the terminal size error after pending and in-flight $transport frames', async source => {
      vi.stubEnv(setting, '16');
      const binding = { ...source, format };
      const oversized = ' '.repeat(MAX_FRAME_BYTES + 1);
      const fetch = vi.fn(async () => new Response(fetch.mock.calls.length === 3 ? oversized : '{}',
        { headers: { 'Content-Type': 'application/json' } }));
      vi.stubGlobal('fetch', fetch);
      let resume!: () => void;
      const gate = new Promise<void>(resolve => { resume = resolve; });
      const trace: string[] = [];
      const release = hub.subscribe(binding, {
        async frame({ signal }) {
          await gate;
          if (!signal.aborted) trace.push('ready');
        },
        status(state) { trace.push(state); },
      });
      const status = vi.fn();
      const releaseSecond = hub.subscribe(binding, { frame: vi.fn(), status });
      const send = async (data: string) => {
        if (source.transport === 'websocket') sockets[0].onmessage!({ data });
        else await vi.advanceTimersByTimeAsync(100);
        await drain();
      };
      await drain();
      if (source.transport === 'websocket') await send('{}');
      await send('{}');
      expect(hub.diagnostics()[0].consumers[0]).toMatchObject({ busy: true, pending: 1 });
      await send(oversized);
      expect(hub.diagnostics()[0].consumers[0].pending).toBe(0);
      expect(status).toHaveBeenLastCalledWith('error', actionable('16'));
      resume();
      await drain();
      expect(trace).toEqual(['connecting', 'open', 'error']);
      release();
      releaseSecond();
      expect(hub.diagnostics()).toEqual([]);
      const frame = vi.fn();
      hub.subscribe(binding, { frame });
      await drain();
      if (source.transport === 'websocket') sockets[1].onmessage!({ data: '{}' });
      await drain();
      expect(frame).toHaveBeenCalledOnce();
    });

    it.each([undefined, '32'])('counts WebSocket UTF-8 bytes up to the configured limit (%s)', async value => {
      vi.stubEnv(setting, value);
      const limit = value === '32' ? 2 * MAX_FRAME_BYTES : MAX_FRAME_BYTES;
      const frame = vi.fn();
      const status = vi.fn();
      hub.subscribe({ ...base, format }, { frame, status });
      await drain();
      const exact = '"' + 'é'.repeat(limit / 2 - 1) + '"';
      sockets[0].onmessage!({ data: exact });
      await drain();
      expect(frame).toHaveBeenCalledOnce();
      sockets[0].onmessage!({ data: exact + ' ' });
      await drain();
      expect(frame).toHaveBeenCalledOnce();
      expect(sockets[0].close).toHaveBeenCalledOnce();
      expect(status).toHaveBeenLastCalledWith('error', actionable(value));
    });

    it.each([undefined, '32'])('bounds streamed HTTP JSON, cancels and stops polling on overflow (%s)', async value => {
      vi.stubEnv(setting, value);
      const limit = value === '32' ? 2 * MAX_FRAME_BYTES : MAX_FRAME_BYTES;
      const cancel = vi.fn();
      const chunk = new Uint8Array(limit / 2).fill(32);
      const fetch = vi.fn(async () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([91])); // JSON array spanning several chunks
          controller.enqueue(chunk);
          controller.enqueue(chunk.subarray(2));
          controller.enqueue(new Uint8Array([93]));
          if (fetch.mock.calls.length === 1) controller.close();
          else controller.enqueue(new Uint8Array([32]));
        },
        cancel,
      }), { headers: { 'Content-Type': 'Application/JSON; charset=UTF-8' } }));
      vi.stubGlobal('fetch', fetch);
      const frame = vi.fn();
      const status = vi.fn();
      hub.subscribe({ ...http, format }, { frame, status });
      await drain();
      expect(frame).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(15000);
      expect(frame).toHaveBeenCalledOnce();
      expect(cancel).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(status).toHaveBeenLastCalledWith('error', actionable(value));
      expect(hub.diagnostics()[0]).toMatchObject({ state: 'error', requests: 0, pollTimers: 0, retryTimers: 0 });
    });

    it('keeps binary frames, other formats and HTTP non-JSON responses at 16 MiB with opt-in', async () => {
      vi.stubEnv(setting, '32');
      const oversized = new ArrayBuffer(MAX_FRAME_BYTES + 1);
      const frame = vi.fn();
      hub.subscribe({ ...base, format }, { frame });
      hub.subscribe({ ...base, format: format + '-other' }, { frame });
      hub.subscribe({ ...base, format: 'waterfall-spectrum-binary-v1' }, { frame });
      const fetch = vi.fn();
      for (const [payloadFormat, mediaType] of [[format, 'application/octet-stream'], [format, 'text/plain'], [http.format, 'application/json']]) {
        fetch.mockResolvedValueOnce(new Response(oversized, { headers: { 'Content-Type': mediaType } }));
        hub.subscribe({ ...http, format: payloadFormat, execution: mediaType }, { frame });
      }
      vi.stubGlobal('fetch', fetch);
      await drain();
      sockets[0].onmessage!({ data: oversized });
      sockets[1].onmessage!({ data: ' '.repeat(oversized.byteLength) });
      sockets[2].onmessage!({ data: oversized });
      await drain();
      expect(frame).not.toHaveBeenCalled();
      expect(hub.diagnostics().map(s => s.state)).toEqual(Array(6).fill('error'));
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

function batch(end: number, count: number, reset = false, lost = 0, epoch = 1) {
  const data = new ArrayBuffer(80 + 8 * count);
  const v = new DataView(data);
  v.setUint32(0, 0x35574647, true);
  v.setUint16(4, 1, true);
  v.setUint16(6, reset ? 5 : 1, true);
  [3, 2, count, 4].forEach((n, i) => v.setUint32(8 + 4 * i, n, true));
  v.setFloat64(24, 8, true);
  v.setFloat64(32, 2800000001, true);
  v.setFloat32(40, -20, true);
  [epoch, end, lost].forEach((n, i) => v.setBigUint64(48 + 8 * i, BigInt(n), true));
  v.setUint32(72, 1, true);
  for (let i = 0; i < count; i++) v.setFloat32(80 + 8 * i, end - count + i + .25, true);
  return data;
}

describe('shared waterfall row history', () => {
  const source = { ...base, format: 'waterfall-rows-binary-v1', legacy: true };
  it('retains complete rows across replacements, lag resets, retunes and reconnects', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const frames: SnapshotFrame[] = [], late: SnapshotFrame[] = [];
    hub.subscribe(source, { frame(f) { frames.push(f); return gate; } });
    await drain();
    const push = async (data: ArrayBuffer) => {
      sockets[sockets.length - 1]!.onmessage!({ data });
      await drain();
    };
    await push(batch(1, 1, true));
    await push(batch(3, 2));
    await push(batch(4, 1));
    await push(batch(5, 1));
    hub.subscribe(source, { frame(f) { late.push(f); } });
    await drain();
    expect(sockets).toHaveLength(1);
    expect(late[0].waterfall?.history?.rows.map(row => row[0])).toEqual([2.25, 3.25, 4.25]);
    expect(late[0].waterfall?.xAxis).toEqual(Float64Array.of(2800000001, 2800000003));
    release();
    await drain();
    expect(frames).toHaveLength(2);
    expect(frames[1].replacements).toBe(2);
    expect(frames[1].waterfall).toBe(late[0].waterfall);
    expect(frames[0].waterfall?.history?.rows[0][0]).toBe(.25);
    await push(batch(12, 3, true, 4));
    expect(frames[frames.length - 1]?.waterfall?.history).toMatchObject({ lost: 4, end: 12, configResets: 0 });
    await push(batch(1, 1, true, 0, 2));
    expect(frames[frames.length - 1]?.waterfall).toMatchObject({ validRows: 1, history: { epoch: 2, configResets: 1, lost: 4 } });
    await push(batch(3, 1, false, 0, 2));
    expect(sockets[0].close).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets).toHaveLength(2);
    await push(batch(7, 3, true, 0, 2));
    expect(frames[frames.length - 1]?.waterfall?.history).toMatchObject({ reconnects: 1, end: 7, configResets: 0, lost: 0 });
  });
});
