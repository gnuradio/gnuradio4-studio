// SPDX-License-Identifier: MIT
import { expect, it, vi } from 'vitest';
import type { Frame } from './index';
import { mockState, mountMock } from './mock-host.mjs';

it('models frame ownership, visibility, cancellation and fatal callback errors', async () => {
  const destroy = vi.fn();
  const replaceChildren = vi.fn();
  const seen: Frame[] = [];
  const mock = mountMock({
    mount(_, context) {
      context.subscribe(frame => {
        if (frame.kind === 'binary') new Uint8Array(frame.bytes)[0] = 42;
        if (frame.kind === 'text') throw Error('invalid payload');
      });
      context.subscribe(frame => { seen.push(frame); });
      return { destroy, update() {} };
    },
  }, { replaceChildren } as unknown as HTMLElement);
  const bytes = Uint8Array.of(3).buffer;
  await mock.publishOrThrow({ kind: 'binary', bytes });
  const first = seen[0];
  expect(first.kind === 'binary' && new Uint8Array(first.bytes)[0]).toBe(3);
  expect(new Uint8Array(bytes)[0]).toBe(3);
  mock.update(mockState({ visible: false }));
  expect(first.signal.aborted).toBe(true);
  expect(await mock.publish({ kind: 'binary', bytes })).toEqual([]);
  mock.update(mockState());
  const value = [1, 2];
  await mock.publishOrThrow({ kind: 'json', value });
  const second = seen[1];
  expect(second.kind === 'json' && Object.isFrozen(second.value)).toBe(true);
  expect(Object.isFrozen(value)).toBe(false);
  expect(second.signal.aborted).toBe(false);
  await expect(mock.publishOrThrow({ kind: 'text', text: 'bad' })).rejects.toThrow('invalid payload');
  expect(second.signal.aborted).toBe(true);
  mock.destroy();
  expect(destroy).toHaveBeenCalledOnce();
  expect(replaceChildren).toHaveBeenCalledOnce();
});

it('aborts pending siblings immediately on strict delivery failure', async () => {
  const cancelled = vi.fn();
  const mock = mountMock({
    mount(_, context) {
      context.subscribe(({ signal }) => new Promise<void>(resolve => {
        signal.addEventListener('abort', () => { cancelled(); resolve(); });
      }));
      context.subscribe(() => { throw Error('bad sample'); });
      return { destroy() {}, update() {} };
    },
  }, { replaceChildren() {} } as unknown as HTMLElement);
  await expect(mock.publishOrThrow({ kind: 'text', text: 'bad' })).rejects.toThrow('bad sample');
  expect(cancelled).toHaveBeenCalledOnce();
});
