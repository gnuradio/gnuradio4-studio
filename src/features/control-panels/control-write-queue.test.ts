import { describe, expect, it, vi } from 'vitest';
import { createControlWriteQueue } from './control-write-queue';

describe('direct runtime control queue', () => {
  it('keeps only the last pending edit, including zero', async () => {
    const queue = createControlWriteQueue();
    const write = vi.fn(async () => {});
    const first = queue.submit(1, write);
    void queue.submit(2, write);
    void queue.submit(0, write);
    await first;
    expect(write.mock.calls).toEqual([[1], [0]]);
  });

  it('discards queued values when permission or target changes during a write', async () => {
    const queue = createControlWriteQueue();
    const oldTarget = vi.fn(async () => {});
    const newTarget = vi.fn(async () => {});
    const first = queue.submit([1], oldTarget);
    void queue.submit([2], oldTarget);
    queue.clear();
    void queue.submit([3], newTarget);
    await first;
    expect(oldTarget.mock.calls).toEqual([[[1]]]);
    expect(newTarget.mock.calls).toEqual([[[3]]]);
  });
});
