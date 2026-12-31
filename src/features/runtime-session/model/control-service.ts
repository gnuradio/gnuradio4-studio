import type { RuntimeSettingsObject, RuntimeSettingsValue, SetBlockSettingsResult } from '../../../lib/api/block-settings';

// Twelve separate commands, including the in-flight operation, fit one
// interactive burst. Reserve two extra waiting places for gesture releases.
const waitingLimit = 11;
const finishReserve = 2;

export type ControlSnapshot = {
  /** A new discrete command would currently be refused. */
  saturated?: boolean;
  requested?: RuntimeSettingsValue;
  accepted?: RuntimeSettingsValue;
  effective?: RuntimeSettingsValue;
  pending: boolean;
  stale: boolean;
  unconfirmed: boolean;
  error?: string;
};

export class ReplacedSample extends DOMException {
  constructor() { super('Replaced by newer gesture sample.', 'AbortError'); }
}

type Listener = () => void;
type Write = {
  patch: RuntimeSettingsObject;
  dispatch(): Promise<SetBlockSettingsResult>;
  resolve(result: SetBlockSettingsResult): void;
  reject(reason: unknown): void;
  gesture?: symbol;
};

const channels = new Map<string, BlockChannel>();

// Serialize whole patches so variable propagation and the inspector can share
// the same ordering as individual fields without splitting an atomic request.
export function blockChannel(execution: string, nodeId: string) {
  const key = JSON.stringify([execution, nodeId]);
  let channel = channels.get(key);
  if (!channel) {
    channel = new BlockChannel(key);
    channels.set(key, channel);
  }
  return channel;
}

class BlockChannel {
  private queue: Write[] = [];
  private active?: Write;
  private observers = new Set<Listener>();
  private states = new Map<string, ControlSnapshot>();
  private reading?: Promise<RuntimeSettingsObject>;
  revision = 0;

  constructor(private key: string) {
    queueMicrotask(() => this.release());
  }

  private release() {
    if (!this.active && !this.reading && !this.observers.size && channels.get(this.key) === this) {
      channels.delete(this.key);
    }
  }

  observe(listener: Listener) {
    this.observers.add(listener);
    return () => {
      this.observers.delete(listener);
      this.release();
    };
  }

  get busy() {
    return Boolean(this.active || this.queue.length);
  }

  state(name: string): ControlSnapshot {
    return this.states.get(name) ?? { pending: false, stale: true, unconfirmed: false };
  }

  snapshot(name: string) {
    return { ...this.state(name), saturated: this.queue.length >= waitingLimit };
  }

  private publish() {
    for (const listener of this.observers) {
      try { listener(); }
      catch (error) { console.error('Control observer failed', error); }
    }
  }

  read(fetch: () => Promise<RuntimeSettingsObject>, signal?: AbortSignal): Promise<RuntimeSettingsObject> {
    if (this.reading) {
      return this.reading.catch(error => {
        if (signal?.aborted || error?.name !== 'AbortError') throw error;
        // The observer owning the shared fetch was destroyed. The remaining
        // observer still needs a read with its own lifetime.
        return this.read(fetch, signal);
      });
    }
    const revision = this.revision;
    const request = fetch().then(values => {
      if (revision !== this.revision) throw new DOMException('Superseded readback.', 'AbortError');
      for (const [name, state] of this.states) {
        if (!Object.prototype.hasOwnProperty.call(values, name)) state.stale = true;
      }
      for (const [name, effective] of Object.entries(values)) {
        const state = this.state(name);
        const confirmed = JSON.stringify(effective) === JSON.stringify(state.accepted);
        this.states.set(name, { ...state, effective, stale: false,
          unconfirmed: state.unconfirmed && !confirmed });
      }
      this.publish();
      return values;
    }, error => {
      if (revision !== this.revision) throw error;
      for (const state of this.states.values()) state.stale = true;
      this.publish();
      throw error;
    }).finally(() => {
      if (this.reading === request) this.reading = undefined;
      this.release();
    });
    this.reading = request;
    return request;
  }

  write(patch: RuntimeSettingsObject, dispatch: Write['dispatch'], gesture?: symbol, terminal = false) {
    return new Promise<SetBlockSettingsResult>((resolve, reject) => {
      // Supersede only intermediate samples. A discrete command, a terminal
      // write or another writer on this field forms an ordering barrier.
      if (gesture && Object.keys(patch).length === 1) {
        const name = Object.keys(patch)[0];
        for (let index = this.queue.length - 1; index >= 0; index--) {
          const earlier = this.queue[index];
          if (!earlier.gesture) break;
          if (!Object.prototype.hasOwnProperty.call(earlier.patch, name)) continue;
          if (earlier.gesture === gesture && Object.keys(earlier.patch).length === 1) {
            this.queue.splice(index, 1);
            earlier.reject(new ReplacedSample());
          }
          break;
        }
      }
      if (this.queue.length >= waitingLimit + (terminal ? finishReserve : 0)) {
        const message = terminal
          ? 'Block busy. Final value refused. Wait for the queue to drain and retry.'
          : 'Block busy. Settings queue full. Retry after pending commands complete.';
        for (const name of Object.keys(patch)) {
          this.states.set(name, { ...this.state(name), error: message });
        }
        this.publish();
        reject(new DOMException(message, 'QuotaExceededError'));
        return;
      }
      this.queue.push({ patch, dispatch, gesture: terminal ? undefined : gesture, resolve, reject });
      for (const [name, requested] of Object.entries(patch)) {
        this.states.set(name, { ...this.state(name), requested, pending: true, error: undefined });
      }
      this.publish();
      void this.drain();
    });
  }

  private async drain() {
    if (this.active) return;
    while ((this.active = this.queue.shift())) {
      const operation = this.active;
      try {
        const result = await operation.dispatch();
        for (const [name, accepted] of Object.entries(operation.patch)) {
          this.states.set(name, { ...this.state(name), accepted, unconfirmed: true, error: undefined });
        }
        operation.resolve(result);
      } catch (error) {
        for (const name of Object.keys(operation.patch)) {
          const state = this.state(name);
          this.states.set(name, { ...state, stale: true, error: String(error) });
        }
        operation.reject(error);
      }
      this.revision++;
      this.reading = undefined;
      for (const name of Object.keys(operation.patch)) {
        this.state(name).pending = this.queue.some(write => Object.prototype.hasOwnProperty.call(write.patch, name));
      }
      this.publish();
    }
    this.release();
  }
}
