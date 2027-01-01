import { describe, expect, it, vi } from 'vitest';
import { variableReadback } from './variable-readback';
import { blockChannel } from '../../runtime-session/model/control-service';
import { mountExtension, mockControl } from '../../../../sdk/mock-bindings.mjs';

describe('extension teardown and shared state', () => {
  it('releases an observer even when an abandoned module throws before returning its owner', () => {
    const mock = mockControl(0);
    expect(() => mountExtension({
      mount(_, { bindings }) {
        if (bindings.level?.kind === 'parameter') bindings.level.observe(() => {});
        throw Error('Interrupted setup');
      },
    }, {} as HTMLElement, { level: mock.handle })).toThrow('Interrupted setup');
    expect(mock.observers()).toBe(0);
  });

  it('discards reads across a write and converges via later observation, including peer changes', async () => {
    const channel = blockChannel('test-1', 'node');
    const release = channel.observe(() => {});
    let delayed!: (values: { x: number }) => void;
    const obsolete = channel.read(() => new Promise(resolve => { delayed = resolve; }));
    await channel.write({ x: 2 }, async () =>
      ({ accepted: true, sessionId: 'session', block: 'node', appliedVia: 'staged_settings' }));
    await channel.read(async () => ({ x: 2 }));
    delayed({ x: 1 });
    await expect(obsolete).rejects.toMatchObject({ name: 'AbortError' });
    expect(channel.state('x')).toMatchObject({ effective: 2, accepted: 2, unconfirmed: false });
    await channel.read(async () => ({ x: 3 }));
    expect(channel.state('x')).toMatchObject({ effective: 3, accepted: 2, unconfirmed: false });
    release();
    expect(blockChannel('test-1', 'node')).not.toBe(channel);
  });

  it('bootstraps detached readback by tab and execution without leaking changes across restart', async () => {
    const address = { tabId: 'source', execution: 'first' };
    const owner = variableReadback(address);
    const receive = vi.fn();
    const wrong = vi.fn();
    const snapshot = [{ id: 'clock', name: 'rate', writable: true, value: 48000 }];
    owner!.send(snapshot);
    const display = variableReadback(address, receive);
    const other = variableReadback({ ...address, execution: 'second' }, wrong);
    try {
      await vi.waitFor(() => expect(receive).toHaveBeenCalledWith(snapshot));
      owner!.send([{ ...snapshot[0], value: 96000 }]);
      await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(2));
      expect(wrong).not.toHaveBeenCalled();
    } finally {
      display?.close();
      other?.close();
      owner?.close();
    }
  });
});
