import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type Surface<T> = {
  id: string;
  target: T;
  child: Window;
  root: HTMLElement;
  dispose(): void;
};

// One renderer owns the React tree, snapshot hub and execution-scoped controls.
// A surface never receives serialized settings handles or an execution token.
export function useInstrumentWindows<T>(valid: (target: T) => boolean) {
  const owned = useRef(new Map<string, Surface<T>>());
  const [, redraw] = useState(0);
  const [blocked, setBlocked] = useState(false);

  function close(id: string) {
    const row = owned.current.get(id);
    if (!row) return;
    owned.current.delete(id);
    row.dispose();
    redraw(n => n + 1);
  }

  useEffect(() => {
    const rows = owned.current;
    const clear = () => {
      const closing = [...rows.values()];
      rows.clear();
      closing.forEach(row => row.dispose());
    };
    window.addEventListener('pagehide', clear);
    return () => { window.removeEventListener('pagehide', clear); clear(); };
  }, []);

  useEffect(() => {
    for (const row of owned.current.values()) {
      if (row.child.closed || !valid(row.target)) close(row.id);
    }
  });

  function open(id: string, title: string, target: T, size = { width: 680, height: 580 }) {
    const existing = owned.current.get(id);
    if (existing && !existing.child.closed) {
      existing.child.focus();
      return true;
    }
    if (existing) close(id);
    const name = 'studio-instrument-' + Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    // This key selects geometry only. The popup name remains unpredictable.
    const key = Array.from(document.title.replace(/^• /, '') + '/' + id)
      .reduce((sum, char) => (Math.imul(sum, 31) + char.charCodeAt(0)) >>> 0, 0);
    const browser = !window.gr4StudioShell?.presentation;
    const storageKey = 'gr4-studio:surface:' + key;
    if (browser) {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
        if (Number.isSafeInteger(saved?.width) && Number.isSafeInteger(saved?.height)) size = saved;
      } catch { /* optional preference */ }
    }
    const width = Math.min(screen.availWidth, Math.max(320, size.width));
    const height = Math.min(screen.availHeight, Math.max(240, size.height));
    let child: Window | null;
    try {
      child = window.open('about:blank', name, `popup,width=${width},height=${height},resizable=yes,studio-key=${key}`);
      if (child?.closed) child = null;
    } catch {
      child = null;
    }
    setBlocked(!child);
    if (!child) return false;
    const doc = child.document;
    doc.title = title;
    const sync = () => {
      const source = document.documentElement;
      doc.documentElement.className = source.className;
      doc.documentElement.style.cssText = source.style.cssText;
      for (const key of Object.keys(doc.documentElement.dataset)) {
        if (!(key in source.dataset)) delete doc.documentElement.dataset[key];
      }
      for (const key of Object.keys(source.dataset)) doc.documentElement.dataset[key] = source.dataset[key];
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true });
    for (const style of document.head.querySelectorAll('link[rel=stylesheet],style')) {
      doc.head.append(style.cloneNode(true));
    }
    const root = doc.createElement('div');
    root.className = 'h-screen bg-panel';
    doc.body.append(root);
    const closed = () => {
      if (owned.current.get(id)?.child === child) close(id);
    };
    function remember() {
      if (!child || child.closed || !browser || !child.innerWidth || !child.innerHeight) return;
      try { localStorage.setItem(storageKey, JSON.stringify({ width: child.innerWidth, height: child.innerHeight })); }
      catch { /* storage disabled */ }
    }
    child.addEventListener('resize', remember);
    child.addEventListener('pagehide', closed, { once: true });
    owned.current.set(id, { id, child, root, target, dispose() {
      remember();
      child.removeEventListener('resize', remember);
      observer.disconnect();
      child.removeEventListener('pagehide', closed);
      if (!child.closed) child.close();
    } });
    redraw(n => n + 1);
    return true;
  }

  const active = [...owned.current.values()].filter(row => !row.child.closed && valid(row.target));
  function render(content: (target: T, close: () => void) => ReactNode) {
    return active.map(row => createPortal(content(row.target, () => close(row.id)), row.root, row.id));
  }
  return { open, close, active, render, blocked };
}
