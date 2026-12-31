import fs from 'node:fs';
import path from 'node:path';

// Electron reports both window bounds and work areas in device-independent
// pixels. Never multiply saved dimensions by a monitor's scale factor.
export function visibleBounds(bounds, displays, primary) {
  if (!bounds || !['x', 'y', 'width', 'height'].every(key => Number.isSafeInteger(bounds[key])) ||
      bounds.width <= 0 || bounds.height <= 0) return;
  const { x, y } = bounds;
  const area = displays.find(({ workArea: a }) =>
    x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height)?.workArea ?? primary.workArea;
  const width = Math.min(area.width, Math.max(320, bounds.width));
  const height = Math.min(area.height, Math.max(240, bounds.height));
  return { width, height, x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)) };
}

export function presentationWindows(screen, filename) {
  let preferences = new Map();
  try { preferences = new Map(JSON.parse(fs.readFileSync(filename, 'utf8'))); }
  catch { /* First launch or unavailable preferences. */ }
  return (win, key) => {
    const fit = bounds => {
      if (win.isDestroyed() || win.isFullScreen() || win.isMaximized()) return;
      const rect = visibleBounds(bounds, screen.getAllDisplays(), screen.getPrimaryDisplay());
      if (rect) win.setBounds(rect);
    };
    fit(preferences.get(key));
    function remember() {
      if (win.isDestroyed()) return;
      preferences.delete(key);
      preferences.set(key, win.getNormalBounds());
      if (preferences.size > 128) preferences.delete(preferences.keys().next().value);
    }
    const adjust = () => { if (!win.isDestroyed()) fit(win.getNormalBounds()); };
    win.on('moved', remember);
    win.on('resized', remember);
    win.on('close', remember);
    screen.on('display-removed', adjust);
    screen.on('display-metrics-changed', adjust);
    win.once('closed', () => {
      screen.off('display-removed', adjust);
      screen.off('display-metrics-changed', adjust);
      try {
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        fs.writeFileSync(filename + '.tmp', JSON.stringify([...preferences]), { mode: 0o600 });
        fs.renameSync(filename + '.tmp', filename);
      } catch { console.warn('Window positions could not be saved.'); }
    });
  };
}
