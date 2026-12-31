import { afterEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../../lib/api/block-settings';
import * as sessions from '../../../lib/api/sessionsApi';
import { executionKey } from './stream-identity';
import { scopedSettings, validatePatch } from './scoped-settings';

const session: sessions.SessionRecord = {
  id: 's', name: 'graph', serverInstanceId: 'server', executionId: 'run-1',
  state: 'running', createdAt: '', updatedAt: '', lastError: null,
};
const binding = {
  execution: executionKey(session), sessionId: 's', nodeId: 'gain', current: () => true,
  parameters: [
    { name: 'gain', label: 'Gain', mutable: true, readOnly: false, valueType: 'float32', valueKind: 'scalar' as const },
    { name: 'name', label: 'Name', mutable: false, readOnly: true, valueKind: 'scalar' as const },
  ],
};
const accepted = { accepted: true, sessionId: 's', block: 'gain', appliedVia: 'staged_settings' };

afterEach(() => vi.restoreAllMocks());

describe('execution-scoped settings', () => {
  it('honors reflected policies, choices, bounds and integer wire types across callers', () => {
    const meta = { ...binding.parameters[0], valueType: 'int', oneOf: [0, 2, 4] };
    const patch = { gain: 0 };
    validatePatch([meta], patch);
    expect(patch.gain).toBe(0);
    expect(() => validatePatch([meta], { gain: 3 })).toThrow();
    expect(() => validatePatch([{ ...meta, minimum: 0, minimumExcluded: true }], patch)).toThrow();
    expect(() => validatePatch([], patch)).toThrow();
    for (const updatePolicy of ['stopped', 'topology', 'future']) {
      expect(() => validatePatch([{ ...meta, updatePolicy }], patch)).toThrow();
    }
    validatePatch([{ ...meta, updatePolicy: 'stopped' }], patch, 'draft');
    validatePatch([{ ...meta, declaredType: 'uint64' }], patch);
    expect(patch.gain).toBe('0');
  });

  it('keeps staging separate from readback and validates identity and reflection before dispatch', async () => {
    vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
    const post = vi.spyOn(api, 'setBlockSettings').mockResolvedValue(accepted);
    vi.spyOn(api, 'getBlockSettings').mockResolvedValueOnce({ gain: 1 }).mockResolvedValue({ gain: 2 });
    const access = scopedSettings(binding);
    expect(access.writable.map(row => row.name)).toEqual(['gain']);
    await expect(access.stage({ name: 'x' })).rejects.toThrow();
    await expect(access.stage({ gain: NaN })).rejects.toThrow();
    await expect(scopedSettings({ ...binding, current: () => false }).stage({ gain: 2 })).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
    expect(await access.stage({ gain: '2' })).toEqual(accepted);
    expect(post).toHaveBeenCalledWith('s', 'gain', { gain: 2 }, 'staged', undefined, 'run-1');
    expect(await access.read()).toEqual({ gain: 1 });
    expect(await access.read()).toEqual({ gain: 2 });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['int', '9007199254740993', '18446744073709551616'],
    ['uint64', '9007199254740993', '-1'],
    ['uint64_t', '18446744073709551615', '18446744073709551616'],
    ['int64', '-9223372036854775808', '-9223372036854775809'],
    ['std::int64_t', '9223372036854775807', '9223372036854775808'],
  ])('round trips %s decimal text %s', async (valueType, exact, outside) => {
    vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
    const post = vi.spyOn(api, 'setBlockSettings').mockResolvedValue(accepted);
    vi.spyOn(api, 'getBlockSettings').mockResolvedValue({ seed: exact });
    const access = scopedSettings({ ...binding, parameters: [{ ...binding.parameters[0], name: 'seed', valueType }] });
    for (const seed of [outside, '1.2', '1e3', Number.MAX_SAFE_INTEGER + 1]) {
      await expect(access.stage({ seed })).rejects.toThrow();
    }
    await access.stage({ seed: exact });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][2]).toEqual({ seed: exact });
    expect(await access.read()).toEqual({ seed: exact });
  });

  it('serializes separate handles, preserves commands and delivers the final gesture after rejection', async () => {
    vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
    let deny!: (reason: Error) => void;
    const post = vi.spyOn(api, 'setBlockSettings').mockImplementationOnce(() =>
      new Promise((_, reject) => { deny = reject; })).mockResolvedValue(accepted);
    const a = scopedSettings(binding);
    const b = scopedSettings(binding);
    const release = a.observe(() => {});
    const gesture = Symbol();
    const rejected = expect(a.stage({ gain: 1 }, gesture)).rejects.toThrow('refused');
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const replaced = expect(a.stage({ gain: 2 }, gesture)).rejects.toMatchObject({ name: 'AbortError' });
    const rapid = a.stage({ gain: 3 }, gesture);
    const action = b.stage({ gain: 4 });
    const final = a.stage({ gain: 5 }, gesture);
    expect(b.snapshot('gain')).toMatchObject({ requested: 5, pending: true });
    deny(new Error('refused'));
    await Promise.all([rejected, replaced, rapid, action, final]);
    expect(post.mock.calls.map(call => call[2].gain)).toEqual([1, 3, 4, 5]);
    expect(b.snapshot('gain')).toMatchObject({ accepted: 5, pending: false, unconfirmed: true });
    vi.spyOn(api, 'getBlockSettings').mockResolvedValueOnce({ gain: 3 }).mockResolvedValue({ gain: 5 });
    await b.read();
    expect(a.snapshot('gain')).toMatchObject({ effective: 3, unconfirmed: true });
    await a.read();
    expect(b.snapshot('gain')).toMatchObject({ effective: 5, unconfirmed: false });
    release();
  });

  it('coalesces alternating samples without crossing a discrete command', async () => {
    vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
    const post = vi.spyOn(api, 'setBlockSettings').mockResolvedValue(accepted);
    const access = scopedSettings({ ...binding, parameters: [binding.parameters[0], { ...binding.parameters[0], name: 'q' }] });
    const x = Symbol(), y = Symbol();
    const jobs = [
      access.stage({ gain: 1 }, x),
      expect(access.stage({ gain: 2 }, x)).rejects.toMatchObject({ name: 'AbortError' }),
      access.stage({ q: 3 }, y), access.stage({ gain: 4 }, x),
      access.stage({ q: 5 }), access.stage({ gain: 6 }, x),
    ];
    await Promise.all(jobs);
    expect(post.mock.calls.map(call => call[2])).toEqual([{ gain: 1 }, { q: 3 }, { gain: 4 }, { q: 5 }, { gain: 6 }]);
  });

  it('prevents a session without execution ID from falling back to unconditional staging', async () => {
    const legacy = { ...session, executionId: undefined };
    vi.spyOn(sessions, 'getSession').mockResolvedValue(legacy);
    const post = vi.spyOn(api, 'setBlockSettings').mockResolvedValue(accepted);
    const access = scopedSettings({ ...binding, execution: executionKey(legacy) });
    await expect(access.stage({ gain: 1 })).rejects.toMatchObject({ name: 'AbortError' });
    expect(post).not.toHaveBeenCalled();
  });

  it('uses the reserved receipt only for staging and still verifies effective reads', async () => {
    const get = vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
    vi.spyOn(api, 'getBlockSettings').mockResolvedValue({ gain: 0 });
    const send = vi.spyOn(api, 'setBlockSettings').mockResolvedValue({ ...accepted, executionId: session.executionId });
    const bound = scopedSettings(binding);
    const off = bound.observe(() => {});
    try {
      await bound.stage({ gain: 1 });
      await bound.stage({ gain: 2 });
      expect(get).toHaveBeenCalledTimes(1);
      expect(bound.snapshot('gain')).toMatchObject({ accepted: 2, unconfirmed: true });
      await bound.read();
      expect(get).toHaveBeenCalledTimes(2);
      expect(bound.snapshot('gain')).toMatchObject({ effective: 0, unconfirmed: true });
      send.mockResolvedValue({ ...accepted, executionId: 'other' });
      await expect(bound.stage({ gain: 3 })).rejects.toMatchObject({ name: 'AbortError' });
      await expect(bound.stage({ gain: 4 })).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(3);
    } finally { off(); }
  });

  it('rejects a matching receipt delivered after disposal and a refused response', async () => {
    vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
    const life = new AbortController();
    const receipt = { ...accepted, executionId: session.executionId };
    vi.spyOn(api, 'setBlockSettings').mockResolvedValueOnce({ ...receipt, accepted: false })
      .mockImplementationOnce(async () => { life.abort(); return receipt; });
    const bound = scopedSettings({ ...binding, signal: life.signal });
    await expect(bound.stage({ gain: 0 })).rejects.toThrow('not accepted');
    await expect(bound.stage({ gain: 1 })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('keeps queued terminal commands as barriers between later samples', async () => {
    vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
    const send = vi.spyOn(api, 'setBlockSettings').mockResolvedValue({ ...accepted, executionId: session.executionId });
    const bound = scopedSettings(binding);
    const token = Symbol();
    await Promise.all([bound.stage({ gain: 1 }), bound.stage({ gain: 2 }, token, true),
      bound.stage({ gain: 3 }, token)]);
    expect(send.mock.calls.map(call => call[2].gain)).toEqual([1, 2, 3]);
  });

  it('bounds discrete work, reserves release slots and recovers after explicit refusal', async () => {
    vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
    let resume!: () => void;
    const post = vi.spyOn(api, 'setBlockSettings').mockImplementationOnce(() =>
      new Promise(resolve => { resume = () => resolve(accepted); })).mockResolvedValue(accepted);
    const bound = scopedSettings(binding);
    const off = bound.observe(() => {});
    try {
      const commands = Array.from({ length: 12 }, (_, gain) => bound.stage({ gain }));
      await expect(bound.stage({ gain: 99 })).rejects.toMatchObject({ name: 'QuotaExceededError' });
      expect(bound.snapshot('gain')).toMatchObject({ saturated: true, pending: true, requested: 11 });
      const last = [12, 13].map(gain => bound.stage({ gain }, Symbol(), true));
      await expect(bound.stage({ gain: 14 }, Symbol(), true)).rejects.toThrow('Final value refused');
      resume();
      await Promise.all([...commands, ...last]);
      expect(bound.snapshot('gain')).toMatchObject({ saturated: false, pending: false, accepted: 13 });
      await bound.stage({ gain: 14 });
      expect(post.mock.calls.map(call => call[2].gain)).toEqual(Array.from({ length: 15 }, (_, i) => i));
    } finally { off(); }
  });

  it('discards late acknowledgements without replay after an execution change', async () => {
    const get = vi.spyOn(sessions, 'getSession').mockResolvedValue(session);
    const post = vi.spyOn(api, 'setBlockSettings').mockImplementation(async () => {
      get.mockResolvedValue({ ...session, executionId: 'run-2' });
      return accepted;
    });
    const access = scopedSettings(binding);
    await expect(access.stage({ gain: 2 })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(access.stage({ gain: 3 })).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(1);
  });
});

it('rejects a whole patch before enqueue or network on any invalid member', async () => {
  const post = vi.spyOn(api, 'setBlockSettings');
  const lookup = vi.spyOn(sessions, 'getSession');
  const gain = { ...binding.parameters[0], declaredType: 'float32', minimum: -60, maximum: 12 };
  const q = { ...gain, name: 'q', minimum: Math.fround(.2), maximum: 12 };
  const access = scopedSettings({ ...binding, parameters: [gain, q] });
  for (const invalid of [Infinity, NaN, -Infinity, 12.1, -61, '', '0x1', 'nan', null, true, [1]]) {
    await expect(access.stage({ q: .2, gain: invalid })).rejects.toThrow();
  }
  expect(lookup).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(access.snapshot('q').pending).toBe(false);
  validatePatch([q], { q: .2 });
  expect(() => validatePatch([q], { q: .19 }, 'draft')).toThrow();
  expect(() => validatePatch([{ ...q, minimumExcluded: true }], { q: .2 })).toThrow();
});

it('checks native widths, fixed extents, enum restrictions and unknown types on draft and live paths', () => {
  for (const mode of ['live', 'draft'] as const) {
    const field = binding.parameters[0];
    for (const [declaredType, value] of [['uint8', 256], ['std::uint8_t', '256'], ['int16_t', '-32769'],
      ['uint8', [1]], ['int16', -32769], ['int32', 1.5], ['float32', 1e40],
      ['float32_vector[2]', [1]], ['uint8_vector', [0, -1]], ['str', 3], ['bool', 2], ['future', 2]] as const) {
      expect(() => validatePatch([{ ...field, declaredType, isCollectionLike: declaredType.includes('vector') }],
        { gain: typeof value === 'object' ? [...value] : value }, mode)).toThrow();
    }
    expect(() => validatePatch([{ ...field, valueType: undefined }], { gain: 1 }, mode)).toThrow();
    const choice = { ...field, declaredType: 'str', valueKind: 'enum' as const, enumChoices: ['AM', 'FM'], oneOf: ['AM'] };
    validatePatch([choice], { gain: 'AM' }, mode);
    expect(() => validatePatch([choice], { gain: 'FM' }, mode)).toThrow();
  }
});
