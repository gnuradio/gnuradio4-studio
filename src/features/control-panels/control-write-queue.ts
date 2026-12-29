import type { RuntimeSettingsValue } from '../../lib/api/block-settings';

// Coalesce slider changes while a write and its readback are in flight.
export function createControlWriteQueue() {
  let pending: (() => Promise<void>) | undefined;
  let flushing = false;
  return {
    clear() { pending = undefined; },
    async submit(value: RuntimeSettingsValue, write: (value: RuntimeSettingsValue) => Promise<void>) {
      pending = () => write(value);
      if (flushing) return;
      flushing = true;
      try {
        while (pending !== undefined) {
          const next = pending;
          pending = undefined;
          await next();
        }
      } finally {
        pending = undefined;
        flushing = false;
      }
    },
  };
}
