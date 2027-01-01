import { expect, it, vi } from 'vitest';
import { cellReceiver } from './cell-receiver';

it('blocks synchronous, replay and awaited echoes until all callbacks finish', async () => {
  const published = vi.fn();
  const publish = () => { if (!receiver.delivering()) published(); };
  const receiver = cellReceiver(async cell => {
    publish();
    if (cell) await new Promise(resolve => setTimeout(resolve, 10));
    publish();
  }, error => { throw error; });
  receiver.deliver({ column: 3, row: 7 });
  receiver.deliver(undefined);
  await Promise.resolve();
  expect(receiver.delivering()).toBe(true);
  await vi.waitFor(() => expect(receiver.delivering()).toBe(false));
  expect(published).not.toHaveBeenCalled();
  publish();
  expect(published).toHaveBeenCalledOnce();
});

it('routes thrown and rejected callback errors to the owning panel', async () => {
  const fail = vi.fn();
  const broken = cellReceiver(cell => {
    if (cell) throw Error('replay');
    return Promise.reject(Error('reset'));
  }, fail);
  broken.deliver({ column: 1, row: 0 });
  broken.deliver(undefined);
  await vi.waitFor(() => expect(fail).toHaveBeenCalledTimes(2));
  expect(broken.delivering()).toBe(false);
});
