// SPDX-License-Identifier: MIT
import { mockState } from './mock-host.mjs';

// Deterministic virtual runtime. Tests explicitly decide when a staged patch
// reaches the simulated block. This also models scheduler delays without timers.
export function mockControl(initial, descriptor = { label: 'Control', writable: true }) {
  const listeners = new Set();
  let snapshot = { effective: initial, pending: false, stale: false, unconfirmed: false };
  let lifetime = 0;
  let delay = 0;
  let rejection;
  let queue = Promise.resolve();
  let revision = 0;
  function update(changes) {
    snapshot = Object.freeze({ ...snapshot, ...changes });
    for (const listener of listeners) listener(snapshot);
  }
  function write(value) {
    const run = lifetime;
    const number = ++revision;
    const refuse = rejection;
    rejection = undefined;
    update({ requested: value, pending: true, error: undefined });
    const result = queue.then(async () => {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (run !== lifetime || snapshot.stale) throw new DOMException('Execution replaced.', 'AbortError');
      const issue = refuse ?? (!descriptor.writable ? 'Read only' : undefined);
      if (issue) {
        update({ pending: revision !== number, error: issue });
        throw Error(issue);
      }
      update({ pending: revision !== number, accepted: value, unconfirmed: true, error: undefined });
    });
    queue = result.catch(() => {});
    return result;
  }

  const handle = {
    kind: 'parameter', descriptor,
    observe(listener) {
      listeners.add(listener);
      try { listener(snapshot); }
      catch (error) {
        listeners.delete(listener);
        throw error;
      }
      return () => listeners.delete(listener);
    },
    refresh: async () => { if (snapshot.stale) throw Error('Disconnected.'); },
    state: () => snapshot, write,
    gesture() {
      let done = false;
      function send(value, end) {
        if (done) return Promise.reject(Error('Gesture ended.'));
        done = end;
        return write(value);
      }
      return { sample: value => send(value, false), finish: value => send(value, true) };
    },
  };
  return {
    handle,
    observers: () => listeners.size,
    delay(ms) { delay = ms; },
    refuseNext(message) { rejection = message; },
    apply(value = snapshot.accepted) {
      if (snapshot.stale) throw Error('Disconnected.');
      update({ effective: value, unconfirmed: value !== snapshot.accepted });
    },
    disconnect() {
      lifetime++;
      update({ stale: true, pending: false });
    },
    reconnect(value) {
      lifetime++;
      update({ stale: false, requested: undefined, accepted: undefined, effective: value, error: undefined, unconfirmed: false });
    },
  };
}

export function mountExtension(module, root, bindings, initial = mockState()) {
  const lifetime = new AbortController();
  const scoped = Object.fromEntries(Object.entries(bindings).map(([name, binding]) => {
    if (!binding) return [name, undefined];
    const subscribe = listener => {
      lifetime.signal.throwIfAborted();
      const release = binding.kind === 'measurement' ? binding.subscribe(listener) : binding.observe(listener);
      lifetime.signal.addEventListener('abort', release, { once: true });
      return () => {
        lifetime.signal.removeEventListener('abort', release);
        release();
      };
    };
    if (binding.kind === 'measurement') return [name, { ...binding, subscribe }];
    return [name, {
      ...binding, observe: subscribe,
      write(value) {
        lifetime.signal.throwIfAborted();
        return binding.write(value);
      },
      gesture() {
        const drag = binding.gesture();
        return {
          sample(value) { lifetime.signal.throwIfAborted(); return drag.sample(value); },
          finish(value) { lifetime.signal.throwIfAborted(); return drag.finish(value); },
        };
      },
    }];
  }));
  let panel;
  try {
    panel = module.mount(root, {
      signal: lifetime.signal, bindings: scoped, panelId: 'mock', extensionId: 'mock/tools',
      async writePatch() { throw Error('Use a runtime fixture to exercise grouped staging.'); },
      saveConfig() {}, report(level, message) { console.warn(level, message); },
    }, initial);
  } catch (error) { lifetime.abort(); throw error; }
  return {
    update(state) {
      lifetime.signal.throwIfAborted();
      panel.update(state);
    },
    destroy() {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      try { panel.destroy(); } finally { root.replaceChildren(); }
    },
  };
}
