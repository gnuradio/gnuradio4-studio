import type { Cell } from '../coordination';

// A returned promise extends the receive turn. Keep this local to a single
// mount so an asynchronous extension cannot block a peer or echo on relink.
export function cellReceiver(receive: (cell?: Cell) => void, fail: (error: unknown) => void) {
  let pending = 0;
  return {
    delivering: () => pending > 0,
    deliver(cell?: Cell) {
      pending++;
      try {
        const result: unknown = receive(cell);
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(result).catch(fail).finally(() => { pending--; });
          return;
        }
      } catch (error) {
        // A replay may run before the membership handle has been assigned.
        queueMicrotask(() => fail(error));
      }
      pending--;
    },
  };
}
