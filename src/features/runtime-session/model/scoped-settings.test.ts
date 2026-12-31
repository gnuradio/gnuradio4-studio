import { afterEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../../lib/api/block-settings';
import * as sessions from '../../../lib/api/sessionsApi';
import { executionKey } from './stream-identity';
import { scopedSettings } from './scoped-settings';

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
    expect(post).toHaveBeenCalledWith('s', 'gain', { gain: 2 }, 'staged', undefined);
    expect(await access.read()).toEqual({ gain: 1 });
    expect(await access.read()).toEqual({ gain: 2 });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([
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
