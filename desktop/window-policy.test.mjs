import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { restrictWindow } from './window-policy.mjs';

function profile() {
  const session = { setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() };
  const window = url => {
    const contents = Object.assign(new EventEmitter(), {
      session, getURL: () => url, isDestroyed: () => false,
      setWindowOpenHandler(handler) { this.open = handler; },
    });
    restrictWindow(contents, { editorUrl: url });
    return contents;
  };
  return { session, window };
}

it('registers once, scopes both callbacks to each live editor origin and denies unregistered frames', () => {
  const { window, session } = profile();
  const a = window('http://127.0.0.1:8123/');
  const b = window('http://localhost:5173/');
  const display = window();
  const check = session.setPermissionCheckHandler.mock.calls[0][0];
  const request = session.setPermissionRequestHandler.mock.calls[0][0];
  expect(session.setPermissionCheckHandler).toHaveBeenCalledTimes(1);
  expect(session.setPermissionRequestHandler).toHaveBeenCalledTimes(1);
  function verify(sender, permission, expected, url = a.getURL(), isMainFrame = true) {
    const details = { requestingUrl: url, isMainFrame };
    expect(check(sender, permission, url, details)).toBe(expected);
    const reply = vi.fn();
    request(sender, permission, reply, details);
    expect(reply).toHaveBeenCalledExactlyOnceWith(expected);
  }
  for (const permission of ['clipboard-sanitized-write', 'speaker-selection', 'fullscreen']) {
    verify(a, permission, true);
    verify(b, permission, true, b.getURL());
    verify(b, permission, false);
    verify(display, permission, false);
    verify(null, permission, false);
    verify(a, permission, false, a.getURL(), false);
  }
  for (const permission of ['media', 'clipboard-read', 'openExternal', 'fileSystem']) verify(a, permission, false);
  a.emit('destroyed');
  verify(a, 'fullscreen', false);
  verify(b, 'fullscreen', true, b.getURL());
  b.getURL = () => 'https://invalid.example/';
  verify(b, 'fullscreen', false, 'http://localhost:5173/');
});

it('denies redirects, subframes, webviews and nested windows and retires children with their owner', () => {
  const { window, session } = profile();
  const editor = window('http://localhost:1234/');
  const spec = { url: 'about:blank', frameName: 'studio-instrument-11-22-33-44' };
  expect(editor.open(spec)).toMatchObject({ action: 'allow', overrideBrowserWindowOptions: {
    webPreferences: { preload: undefined, nodeIntegration: false, contextIsolation: true, sandbox: true },
  } });
  expect(editor.open({ ...spec, url: 'https://invalid.example' }).action).toBe('deny');
  expect(editor.open({ ...spec, frameName: 'other' }).action).toBe('deny');
  const surface = Object.assign(new EventEmitter(), { session, setWindowOpenHandler: vi.fn() });
  const child = Object.assign(new EventEmitter(), { webContents: surface, destroy: vi.fn(), isDestroyed: () => false });
  editor.emit('did-create-window', child);
  expect(surface.setWindowOpenHandler.mock.calls[0][0](spec).action).toBe('deny');
  for (const sender of [editor, surface]) {
    for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview']) {
      const preventDefault = vi.fn();
      sender.emit(event, { preventDefault });
      expect(preventDefault).toHaveBeenCalledOnce();
    }
  }
  editor.emit('did-start-navigation', {}, '', false, true);
  expect(child.destroy).not.toHaveBeenCalled();
  editor.emit('did-navigate');
  expect(child.destroy).toHaveBeenCalledOnce();
  const other = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { session, setWindowOpenHandler: vi.fn() }),
    destroy: vi.fn(), isDestroyed: () => false,
  });
  editor.emit('did-create-window', other);
  editor.emit('render-process-gone');
  expect(other.destroy).toHaveBeenCalledOnce();
  editor.emit('destroyed');
  expect(child.destroy).toHaveBeenCalledOnce();
});

it('allows first-use isolation reload only for the current top-level application document', () => {
  const { window } = profile();
  const editor = window('http://localhost:5173/');
  for (const name of ['will-frame-navigate', 'will-navigate']) {
    const event = { url: editor.getURL(), isMainFrame: true, preventDefault: vi.fn() };
    editor.emit(name, event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    editor.emit(name, { ...event, isMainFrame: false });
    editor.emit(name, { ...event, url: editor.getURL() + 'untrusted' });
    editor.emit(name, { ...event, url: 'https://invalid.example/' });
    expect(event.preventDefault).toHaveBeenCalledTimes(3);
  }
});
