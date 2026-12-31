import { expect, it, vi } from 'vitest';
import * as api from '../../../lib/api/block-settings';
import * as sessions from '../../../lib/api/sessionsApi';
import { extensionControl } from './extension-controls';
import { executionKey } from '../../runtime-session/model/stream-identity';

const session: sessions.SessionRecord = {
  id: 's', name: 'g', state: 'running', serverInstanceId: 'server',
  createdAt: '', updatedAt: '', executionId: 'r', lastError: null,
};
const field = {
  name: 'gain', label: 'Gain', valueKind: 'scalar' as const, valueType: 'float32', mutable: true, readOnly: false,
};
const target = { kind: 'parameter' as const, node: { id: 'a', type: 'test', values: {}, parameters: [field] }, field, writable: true };
function control(signal: AbortSignal) {
  return extensionControl(target, {
    sessionId: 's', execution: executionKey(session), signal, current: () => !signal.aborted,
    writable: true, variable: () => undefined, updateVariable: vi.fn(),
  }).handle;
}

it('rejects the terminal sample on transport abort', async () => {
  const lifetime = new AbortController();
  vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
  vi.spyOn(api, 'setBlockSettings').mockRejectedValue(new DOMException('Transport stopped', 'AbortError'));
  try {
    await expect(control(lifetime.signal).gesture().finish(7)).rejects.toThrow('Transport stopped');
  } finally {
    lifetime.abort();
    vi.restoreAllMocks();
  }
});

it('drops observers that throw during registration', async () => {
  const lifetime = new AbortController();
  const binding = control(lifetime.signal);
  const listener = vi.fn(() => { throw Error('fixture'); });
  try {
    expect(() => binding.observe(listener)).toThrow('fixture');
    vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
    vi.spyOn(api, 'getBlockSettings').mockResolvedValue({ gain: 1 });
    await binding.refresh();
    expect(listener).toHaveBeenCalledTimes(1);
  } finally {
    lifetime.abort();
    vi.restoreAllMocks();
  }
});

it('edits a graph literal only while its original owner is current', async () => {
  const lifetime = new AbortController();
  let value = 1;
  let current = true;
  const { handle } = extensionControl(target, {
    signal: lifetime.signal, current: () => current, writable: true, variable: () => undefined, updateVariable: vi.fn(),
    draft: { read: () => value, save: next => { value = Number(next); } },
  });
  await handle.write(2);
  expect(handle.state()).toMatchObject({ source: 'graph', effective: 2, pending: false, stale: false });
  current = false;
  await expect(handle.write(3)).rejects.toThrow();
  expect(value).toBe(2);
  lifetime.abort();
});

it('exposes native metadata and refuses a widened gesture, an expired release and an expression write', async () => {
  const lifetime = new AbortController();
  const post = vi.spyOn(api, 'setBlockSettings');
  const reflected = { ...target, field: { ...field, declaredType: 'float32', minimum: -60, maximum: 12,
    unit: 'dB', defaultValue: '0' } };
  const scope = { sessionId: 's', execution: executionKey(session), signal: lifetime.signal,
    current: () => true, writable: true, variable: () => undefined, updateVariable: vi.fn(),
    constraints: { minimum: -100, maximum: 100, step: .1 } };
  try {
    const control = extensionControl(reflected, scope);
    expect(control.handle.descriptor).toMatchObject({ unit: 'dB', minimum: -60, maximum: 12, step: .1,
      defaultValue: '0', declaredType: 'float32' });
    const gesture = control.handle.gesture();
    await expect(gesture.sample(13)).rejects.toThrow(/at most/);
    await expect(control.handle.write(NaN)).rejects.toThrow();
    const locked = extensionControl({ ...reflected, writable: false }, scope);
    await expect(locked.handle.write(0)).rejects.toThrow(/read only/);
    lifetime.abort();
    await expect(gesture.finish(0)).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
  } finally {
    lifetime.abort();
    vi.restoreAllMocks();
  }
});

it('shows unavailable readback while submission is busy without an expired-binding fault or a write', async () => {
  const lifetime = new AbortController();
  const post = vi.spyOn(api, 'setBlockSettings');
  try {
    const { handle, update } = extensionControl(target, { sessionId: 's', execution: executionKey(session),
      signal: lifetime.signal, current: () => false, writable: true, variable: () => undefined, updateVariable: vi.fn() });
    handle.observe(vi.fn());
    update(true);
    await Promise.resolve();
    expect(handle.state()).toMatchObject({ source: 'runtime', stale: true, error: undefined });
    await expect(handle.write(1)).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
  } finally {
    lifetime.abort();
    vi.restoreAllMocks();
  }
});
