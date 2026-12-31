// Electron stores one pair of callbacks per Session. Only registered editor
// WebContents can request permissions, including when several share a profile.
const policies = new WeakMap();
const grants = new Set(['fullscreen', 'clipboard-sanitized-write', 'speaker-selection']);

function originOf(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin;
  } catch { /* Missing or invalid requester. */ }
  return null;
}

function sessionEditors(session) {
  let editors = policies.get(session);
  if (editors) return editors;
  editors = new WeakMap();
  policies.set(session, editors);
  function allowed(sender, permission, url, details) {
    const expected = editors.get(sender);
    return Boolean(expected && grants.has(permission) && details?.isMainFrame === true &&
      !sender.isDestroyed() && originOf(sender.getURL()) === expected && originOf(url) === expected);
  }
  session.setPermissionCheckHandler(allowed);
  session.setPermissionRequestHandler((sender, permission, respond, details) =>
    respond(allowed(sender, permission, details?.requestingUrl, details)));
  return editors;
}

const deny = () => ({ action: 'deny' });
const prevent = event => event.preventDefault();

export function restrictWindow(contents, { editorUrl, display = false } = {}) {
  const editors = sessionEditors(contents.session);
  // The isolation service worker can reload the initial document on first use.
  // Permit only the current HTTP(S) document, never redirects or child frames.
  const navigate = event => {
    if ((editorUrl || display) && event.isMainFrame !== false && originOf(event.url) &&
        event.url === contents.getURL()) return;
    event.preventDefault();
  };
  contents.on('will-navigate', navigate);
  contents.on('will-frame-navigate', event => event.isMainFrame ? navigate(event) : prevent(event));
  contents.on('will-redirect', prevent);
  contents.on('will-attach-webview', prevent);
  const origin = originOf(editorUrl);
  if (!origin) {
    contents.setWindowOpenHandler(deny);
    return;
  }
  editors.set(contents, origin);
  const children = new Set();
  contents.setWindowOpenHandler(({ url, frameName }) => {
    if (originOf(contents.getURL()) !== origin || url !== 'about:blank' ||
        !/^studio-instrument-\d{1,10}(?:-\d{1,10}){3}$/.test(frameName)) return deny();
    return { action: 'allow', overrideBrowserWindowOptions: {
      autoHideMenuBar: true, minWidth: 320, minHeight: 240, resizable: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: undefined },
    } };
  });
  contents.on('did-create-window', child => {
    children.add(child);
    restrictWindow(child.webContents);
    child.once('closed', () => children.delete(child));
    child.webContents.once('render-process-gone', () => {
      if (!child.isDestroyed()) child.destroy();
    });
  });
  const closeChildren = () => {
    for (const child of children) if (!child.isDestroyed()) child.destroy();
    children.clear();
  };
  // A denied navigation can still emit did-start-navigation. Only a
  // committed main-frame replacement retires the owner's surfaces.
  contents.on('did-navigate', closeChildren);
  contents.on('render-process-gone', closeChildren);
  contents.once('destroyed', () => {
    editors.delete(contents);
    closeChildren();
  });
}
