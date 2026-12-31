export function claimDisplay(key: string, granted: () => void, revoke: () => void, failed: () => void) {
  const name = 'gr4-studio:display-owner:' + key;
  const controller = new AbortController();
  let unlock: (() => void) | undefined;
  let holding = false;
  let timer: ReturnType<typeof setTimeout>;
  function release() {
    if (controller.signal.aborted) return;
    controller.abort();
    clearTimeout(timer);
    window.removeEventListener('pagehide', surrender);
    unlock?.();
  }
  function surrender() {
    if (controller.signal.aborted) return;
    if (holding) revoke();
    release();
  }
  function acquire() {
    if (controller.signal.aborted) return;
    holding = true;
    clearTimeout(timer);
    granted();
  }
  function timeout() {
    if (controller.signal.aborted) return;
    release();
    failed();
  }
  window.addEventListener('pagehide', surrender);
  timer = setTimeout(timeout, 4000);

  if (!navigator.locks) {
    // A version upgrade waits for every previous connection to close. The
    // live owner closes after teardown, and the browser closes its connection
    // if the renderer dies. The empty database stores no ownership token.
    function open(version?: number) {
      let request: IDBOpenDBRequest;
      try { request = indexedDB.open(name, version); }
      catch { timeout(); return; }
      let upgraded = false;
      request.onupgradeneeded = () => {
        if (controller.signal.aborted) request.transaction?.abort();
        else upgraded = true;
      };
      request.onsuccess = () => {
        const db = request.result;
        if (controller.signal.aborted || !upgraded) {
          db.close();
          if (!controller.signal.aborted) open(db.version + 1);
          return;
        }
        db.onversionchange = surrender;
        db.onclose = surrender;
        unlock = () => db.close();
        acquire();
      };
      request.onerror = () => {
        if (controller.signal.aborted) return;
        if (request.error?.name === 'VersionError') open();
        else timeout();
      };
    }
    open();
    return release;
  }

  // BroadcastChannel asks the live owner to release. Only the lock grant
  // acknowledges that the previous display tore down its transports.
  const token = crypto.getRandomValues(new Uint32Array(4)).join('-');
  const channel = new BroadcastChannel(name);
  let resolveLock: (() => void) | undefined;
  unlock = () => {
    if (localStorage.getItem(name) === token) localStorage.removeItem(name);
    channel.close();
    resolveLock?.();
  };
  channel.onmessage = ({ data }) => { if (data?.release === token) surrender(); };
  const previous = localStorage.getItem(name);
  if (previous) channel.postMessage({ release: previous });
  void navigator.locks.request(name, { signal: controller.signal }, async () => {
    if (controller.signal.aborted) return;
    const untilReleased = new Promise<void>(resolve => { resolveLock = resolve; });
    localStorage.setItem(name, token);
    acquire();
    await untilReleased;
  }).catch(timeout);
  return release;
}
