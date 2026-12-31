import { InstrumentPane } from '../../components/instrument-pane';
import { useEffect, useRef, useState, type ReactNode, type PointerEvent, type KeyboardEvent } from 'react';
import type { InstrumentWorkspace, Placement } from '../graph-document/model/studio-workspace';
import { intersects } from '../graph-document/model/studio-workspace';
import { constrain, grid } from '../graph-document/model/placement';

type Props = {
  board: InstrumentWorkspace;
  fit?: boolean;
  design: boolean;
  selected?: string;
  select(id: string): void;
  detach?(id: string): void;
  move?(p: Placement): void;
  instruments: Map<string, { title: string; content: ReactNode }>;
};

type Gesture = { original: Placement; resize: boolean; x: number; y: number; pointer: number };

export function Freeform({ board, fit, design, selected, select, move, detach, instruments }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = viewport.current;
    if (!element || !fit) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setBounds({ width, height });
    });
    observer.observe(element);
    element.scrollTo(0, 0);
    return () => observer.disconnect();
  }, [fit]);
  const gesture = useRef<Gesture>();
  const [preview, setPreview] = useState<Placement>();
  const blocked = (p: Placement) => !board.overlap && board.placements.some(other => intersects(other, p));
  function update(p: Placement, resize: boolean, dx: number, dy: number, snap: boolean) {
    if (!dx && !dy) return p;
    const raw = resize ? { ...p, width: p.width + dx, height: p.height + dy }
      : { ...p, x: p.x + dx, y: p.y + dy };
    const next = constrain(raw, snap);
    if (snap) {
      // Give nearby aligned edges priority over the coarse grid. Alt
      // bypasses both. Don't alter the axis the user didn't move.
      for (const axis of ['x', 'y'] as const) {
        const dimension = axis === 'x' ? 'width' : 'height';
        let closest = 6;
        for (const other of rows) {
          if (other.panelId === p.panelId) continue;
          for (const edge of [other[axis], other[axis] + other[dimension]]) {
            for (const offset of resize ? [raw[dimension]] : [0, p[dimension]]) {
              const delta = edge - (raw[axis] + offset);
              if (Math.abs(delta) >= closest) continue;
              closest = Math.abs(delta);
              if (resize) next[dimension] = raw[dimension] + delta;
              else next[axis] = raw[axis] + delta;
            }
          }
        }
      }
      Object.assign(next, constrain(next, false));
    }
    return resize ? { ...p, width: dx ? next.width : p.width, height: dy ? next.height : p.height }
      : { ...p, x: dx ? next.x : p.x, y: dy ? next.y : p.y };
  }
  function cancel() {
    gesture.current = undefined;
    setPreview(undefined);
  }
  useEffect(() => { cancel(); }, [design]);
  function pointer(e: PointerEvent, finish: boolean) {
    const drag = gesture.current;
    const view = viewport.current;
    if (!move || !drag || !view || e.pointerId !== drag.pointer) return;
    const p = update(drag.original, drag.resize, (e.clientX + view.scrollLeft - drag.x) / scale,
      (e.clientY + view.scrollTop - drag.y) / scale, board.snap && !e.altKey);
    if (!finish) return setPreview(p);
    cancel();
    if (p !== drag.original && !blocked(p)) move(p);
  }
  function handle(p: Placement, resize: boolean) {
    return {
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        if (e.button !== 0 || gesture.current || !viewport.current) return;
        select(p.panelId);
        e.currentTarget.setPointerCapture(e.pointerId);
        gesture.current = { original: p, resize, x: e.clientX + viewport.current.scrollLeft,
          y: e.clientY + viewport.current.scrollTop, pointer: e.pointerId };
      },
      onPointerMove: (e: PointerEvent) => pointer(e, false),
      onPointerUp: (e: PointerEvent) => pointer(e, true),
      onLostPointerCapture: cancel,
      onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
        if (e.key === 'Escape') return cancel();
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        const step = e.altKey ? 1 : grid;
        const next = update(p, resize || e.shiftKey, e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
          e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0, false);
        if (!blocked(next)) move?.(next);
        requestAnimationFrame(() => viewport.current?.querySelector(':focus')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
      },
    };
  }
  const rows = board.placements.filter(p => !p.hidden && instruments.has(p.panelId));
  const left = fit && rows.length ? Math.min(...rows.map(p => p.x)) - grid : 0;
  const top = fit && rows.length ? Math.min(...rows.map(p => p.y)) - grid : 0;
  const width = Math.max(0, ...rows.map(p => p.x + p.width + grid - left));
  const height = Math.max(0, ...rows.map(p => p.y + p.height + grid - top));
  const scale = fit && bounds.width && bounds.height ? Math.min(1, bounds.width / width, bounds.height / height) : 1;
  const guides = rows.filter(row => preview && row.panelId !== preview.panelId);
  const aligned = (axis: 'x' | 'y', dimension: 'width' | 'height') => {
    if (!preview) return [];
    return [preview[axis], preview[axis] + preview[dimension]].filter(edge =>
      guides.some(p => p[axis] === edge || p[axis] + p[dimension] === edge));
  };
  return <div ref={viewport} className="instrument-viewport" data-design={design}>
    <div className="relative min-h-full min-w-full" style={{
      width, height, zoom: scale,
    }}>
      {!rows.length && !design && <p className="p-8 text-sm text-slate-400">No instruments on this canvas.</p>}
      {rows.map((row, zIndex) => {
        const p = preview?.panelId === row.panelId ? preview : row;
        const { title, content } = instruments.get(p.panelId)!;
        return <section key={p.panelId} tabIndex={-1} data-instrument={p.panelId} aria-label={title}
          className="instrument-frame" data-selected={design && selected === p.panelId}
          data-invalid={p === preview && blocked(p)}
          style={{ left: p.x - left, top: p.y - top, width: p.width, height: p.height, zIndex: p === preview ? rows.length + 1 : selected === p.panelId ? rows.length : zIndex }}
          onFocusCapture={() => select(p.panelId)} onPointerDownCapture={() => select(p.panelId)}>
          {move || detach ? <InstrumentPane title={move ? <button type="button" className="instrument-grip" {...handle(row, false)}
              aria-label={'Move ' + title} title="Drag or use arrows · Shift resizes · Alt for fine positioning">
              <span aria-hidden>⠿</span><span className="truncate">{title}</span>
              {(design || p === preview) && <small>{p.width} × {p.height}</small>}
            </button> : <span className="truncate">{title}</span>}
            action={detach && <button type="button" className="instrument-detach" aria-label={'Detach ' + title}
              title="Detach instrument" onClick={() => detach(p.panelId)}>↗</button>}
          >{content}</InstrumentPane> : <div className="min-h-0 flex-1 overflow-auto">{content}</div>}
          {move && <button type="button" className="instrument-resize" aria-label={'Resize ' + title} {...handle(row, true)} />}
        </section>;
      })}
      {aligned('x', 'width').map(x => <i key={x} className="instrument-guide h-full border-l" style={{ left: x - left }} />)}
      {aligned('y', 'height').map(y => <i key={y} className="instrument-guide w-full border-t" style={{ top: y - top }} />)}
    </div>
  </div>;
}
