import { useEffect, useRef, useState, type ReactNode, type PointerEvent, type KeyboardEvent } from 'react';
import type { InstrumentWorkspace, Placement } from '../graph-document/model/studio-workspace';
import { intersects } from '../graph-document/model/studio-workspace';
import { constrain, grid } from '../graph-document/model/placement';

type Props = {
  board: InstrumentWorkspace;
  design: boolean;
  selected?: string;
  select(id: string): void;
  detach?(id: string): void;
  move(p: Placement): void;
  drop(id: string, point: { x: number; y: number }): void;
  instruments: Map<string, { title: string; content: ReactNode }>;
};

type Gesture = { original: Placement; resize: boolean; x: number; y: number; pointer: number };

export function Freeform({ board, design, selected, select, move, drop, detach, instruments }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture>();
  const [preview, setPreview] = useState<Placement>();
  const blocked = (p: Placement) => !board.overlap && board.placements.some(other => intersects(other, p));
  function update(p: Placement, resize: boolean, dx: number, dy: number, snap: boolean) {
    if (!dx && !dy) return p;
    const next = constrain(resize ? { ...p, width: p.width + dx, height: p.height + dy }
      : { ...p, x: p.x + dx, y: p.y + dy }, snap);
    return resize ? { ...p, width: dx ? next.width : p.width, height: dy ? next.height : p.height }
      : { ...p, x: dx ? next.x : p.x, y: dy ? next.y : p.y };
  }
  function cancel() {
    gesture.current = undefined;
    setPreview(undefined);
  }
  useEffect(() => { if (!design) cancel(); }, [design]);
  function pointer(e: PointerEvent, finish: boolean) {
    const drag = gesture.current;
    const view = viewport.current;
    if (!design || !drag || !view || e.pointerId !== drag.pointer) return;
    const p = update(drag.original, drag.resize, e.clientX + view.scrollLeft - drag.x,
      e.clientY + view.scrollTop - drag.y, board.snap && !e.altKey);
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
        if (!blocked(next)) move(next);
        requestAnimationFrame(() => viewport.current?.querySelector(':focus')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
      },
    };
  }
  const rows = board.placements.filter(p => !p.hidden && instruments.has(p.panelId));
  const guides = rows.filter(row => preview && row.panelId !== preview.panelId);
  return <div ref={viewport} className="instrument-viewport" data-design={design}
    onDragOver={e => { if (design && e.dataTransfer.types.includes('application/x-studio-panel')) e.preventDefault(); }}
    onDrop={e => {
      if (!design) return;
      const id = e.dataTransfer.getData('application/x-studio-panel');
      if (!id) return;
      e.preventDefault();
      const view = e.currentTarget;
      const bounds = view.getBoundingClientRect();
      drop(id, { x: e.clientX - bounds.left + view.scrollLeft, y: e.clientY - bounds.top + view.scrollTop });
    }}>
    <div className="relative min-h-full min-w-full" style={{
      width: Math.max(0, ...rows.map(p => p.x + p.width + grid)),
      height: Math.max(0, ...rows.map(p => p.y + p.height + grid)),
    }}>
      {!rows.length && <p className="p-8 text-sm text-slate-400">{design
        ? 'Drag an instrument here or choose Place in the sidebar.' : 'No instruments on this canvas.'}</p>}
      {rows.map((row, zIndex) => {
        const p = preview?.panelId === row.panelId ? preview : row;
        const { title, content } = instruments.get(p.panelId)!;
        return <section key={p.panelId} tabIndex={-1} data-instrument={p.panelId} aria-label={title}
          className="instrument-frame" data-selected={design && selected === p.panelId}
          data-invalid={p === preview && blocked(p)}
          style={{ left: p.x, top: p.y, width: p.width, height: p.height, zIndex: p === preview ? rows.length + 1 : selected === p.panelId ? rows.length : zIndex }}
          onFocusCapture={() => select(p.panelId)} onPointerDownCapture={() => select(p.panelId)}>
          {(design || detach) && <header className="instrument-bar">
            {design ? <button type="button" className="instrument-grip" {...handle(row, false)}
              aria-label={'Move ' + title} title="Drag or use arrows · Shift resizes · Alt for fine positioning">
              <span aria-hidden>⠿</span><span className="truncate">{title}</span>
              <small>{p.width} × {p.height}</small>
            </button> : <span className="truncate">{title}</span>}
            {detach && <button type="button" className="instrument-detach" aria-label={'Detach ' + title}
              title="Detach instrument" onClick={() => detach(p.panelId)}>↗</button>}
          </header>}
          <div className={detach ? 'instrument-body' : 'min-h-0 flex-1 overflow-auto'}>{content}</div>
          {design && <button type="button" className="instrument-resize" aria-label={'Resize ' + title} {...handle(row, true)} />}
        </section>;
      })}
      {preview && guides.some(p => p.x === preview.x) && <i className="instrument-guide h-full border-l" style={{ left: preview.x }} />}
      {preview && guides.some(p => p.y === preview.y) && <i className="instrument-guide w-full border-t" style={{ top: preview.y }} />}
    </div>
  </div>;
}
