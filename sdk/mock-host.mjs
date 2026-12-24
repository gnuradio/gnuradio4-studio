// SPDX-License-Identifier: MIT
export function mockState(overrides = {}) {
  return {
    size: { width: 640, height: 360, pixelRatio: 1 }, visible: true,
    execution: 'running', connection: 'open', canReadSettings: false, canWriteSettings: false,
    theme: { id: 'mock', surface: '#ffffff', text: '#101010', accent: '#005cbd' },
    config: { version: 1, values: {}, persistent: false }, ...overrides,
  };
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

export function mountMock(module, root, context = {}, state = mockState()) {
  const lifetime = new AbortController();
  const consumers = new Set();
  const unavailable = async () => { throw Error('Supply a settings fixture.'); };
  const instance = module.mount(root, {
    panelId: 'mock', visualizationId: 'mock/widget', bindingId: 'mock/source',
    block: { typeId: 'mock', instanceName: 'test', parameters: [] },
    readSettings: unavailable, stageSettings: unavailable, saveConfig() {}, report() {},
    ...context, signal: lifetime.signal,
    subscribe(consume) {
      lifetime.signal.throwIfAborted();
      const item = { consume, controller: new AbortController() };
      consumers.add(item);
      return () => { consumers.delete(item); item.controller.abort(); };
    },
  }, state);
  function destroy() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    for (const item of consumers) item.controller.abort();
    consumers.clear();
    try { instance.destroy(); } finally { root.replaceChildren(); }
  }
  function deliveries(frame) {
    if (!state.visible || !consumers.size) return [];
    const fixture = { receivedAt: Date.now(), dropped: 0, reportSequence() {}, ...frame };
    if (frame.kind === 'json') fixture.value = freeze(structuredClone(frame.value));
    return [...consumers].map(async item => {
      const copy = { ...fixture, signal: item.controller.signal };
      if (frame.kind === 'binary') copy.bytes = frame.bytes.slice(0);
      await item.consume(copy);
    });
  }
  return {
    update(next) {
      lifetime.signal.throwIfAborted();
      if (state.visible && !next.visible) {
        for (const item of consumers) {
          item.controller.abort();
          item.controller = new AbortController();
        }
      }
      state = next;
      instance.update(next);
    },
    async publish(frame) { return Promise.allSettled(deliveries(frame)); },
    async publishOrThrow(frame) {
      // A sibling callback may be waiting for its abort signal.
      try { await Promise.all(deliveries(frame)); }
      catch (error) { destroy(); throw error; }
    },
    destroy,
  };
}
