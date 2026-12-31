import { useRef, useState, type ReactNode } from 'react';
import { useEditorStore } from '../graph-editor/store/editorStore';
import { allocateWorkspaceId, hasOverlap, type InstrumentWorkspace, type InstrumentWorkspaces, type Placement, type StudioPanelSpec } from '../graph-document/model/studio-workspace';
import { planInstruments } from '../application/plan-instruments';
import { ApplicationView, type ApplicationViewProps } from '../application/application-view';
import type { WorkspacePanelViewModel } from './workspace-view';
import { useInstrumentWindows } from './instrument-windows';
import { place } from '../graph-document/model/placement';
import { duplicateInstrument, initialPlacements } from './model/placements';
import { Freeform } from './freeform';
import './instruments.css';

type Props = Omit<ApplicationViewProps, 'locked' | 'board' | 'mounted'> & {
  design: boolean;
  authoring: ReactNode;
  editPlot(id: string): void;
  docked(entries: WorkspacePanelViewModel[], detach: (id: string) => void): ReactNode;
};

function label(panel: StudioPanelSpec) {
  return panel.title || panel.nodeId || panel.id;
}

export function Instruments({ design, authoring, docked, editPlot, panelEntries, layout, ...runtime }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const saved = useEditorStore(state => state.workspaces);
  const panels = useEditorStore(state => state.studioPanels);
  const setPanels = useEditorStore(state => state.setStudioPanels);
  const boards = saved?.boards ?? [];
  const board = boards.find(row => row.id === saved?.active);
  const [selected, select] = useState<string>();
  const [collapsed, collapse] = useState(false);
  const [confirm, request] = useState<string>();
  const placements = new Map(board?.placements.map(row => [row.panelId, row]));
  const shown = (p: StudioPanelSpec) => board ? placements.get(p.id)?.hidden === false : p.visible;
  const visible = panelEntries.filter(entry => shown(entry.panel));
  const windows = useInstrumentWindows<string>(id => visible.some(entry => entry.panel.id === id));
  const detached = new Map(windows.active.map(row => [row.id, row.child]));
  const save = (workspaces: InstrumentWorkspaces) => useEditorStore.setState({ workspaces });
  function change(patch: Partial<InstrumentWorkspace>) {
    if (board) save({ active: board.id, boards: boards.map(row => row.id === board.id ? { ...board, ...patch } : row) });
  }
  function create() {
    const id = allocateWorkspaceId('canvas', boards);
    let index = boards.length + 1;
    while (boards.some(row => row.name === 'Workspace ' + index)) index++;
    const name = 'Workspace ' + index;
    const rows = initialPlacements(panels, host.current?.clientWidth ?? 1024);
    save({ active: id, boards: [...boards, { id, name, snap: true, overlap: true, placements: rows }] });
  }
  function detach(id: string) {
    const instrument = instruments.get(id);
    if (!instrument) return;
    select(id);
    windows.open(id, instrument.title, id);
  }
  function move(p: Placement) {
    if (board) change({ placements: [...board.placements.filter(row => row.panelId !== p.panelId), p] });
  }
  function focus(id: string) {
    select(id);
    const child = detached.get(id);
    if (child) return child.focus();
    const frame = document.querySelector<HTMLElement>('[data-instrument="' + CSS.escape(id) + '"]');
    frame?.focus({ preventScroll: true });
    frame?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function drop(id: string, point?: { x: number; y: number }) {
    if (!board || !panels.some(p => p.id === id)) return;
    windows.close(id);
    change(place(board, id, point));
    select(id);
    requestAnimationFrame(() => focus(id));
  }
  function toggle(p: StudioPanelSpec) {
    if (!board) setPanels(panels.map(row => row === p ? { ...p, visible: !p.visible } : row));
    else if (!placements.has(p.id)) {
      if (design) drop(p.id);
    } else {
      // Visibility alone never raises, snaps or moves a saved rectangle.
      change({ placements: board.placements.map(row => row.panelId === p.id ? { ...row, hidden: !row.hidden } : row) });
      if (!shown(p)) requestAnimationFrame(() => focus(p.id));
    }
  }
  function duplicate(p: StudioPanelSpec) {
    const copy = duplicateInstrument(p, panels);
    setPanels([...panels, copy]);
    select(copy.id);
    requestAnimationFrame(() => focus(copy.id));
  }
  const active = panels.find(p => p.id === selected);
  const current = active && placements.get(active.id);
  const canSeparate = !design || !board?.overlap ||
    !hasOverlap(board.placements);
  const instruments = planInstruments(visible, runtime);
  const local = visible.filter(entry => !detached.has(entry.panel.id));
  const canvas = new Map([...instruments].filter(([id]) => !detached.has(id)));
  return <div className="flex h-full min-w-0">
    <aside aria-label="Instruments" className={'instrument-nav ' + (collapsed ? 'is-collapsed' : '')}>
      <div className="flex items-center justify-between">
        {!collapsed && <h2>Workspaces</h2>}
        <button aria-label={collapsed ? 'Show instruments' : 'Collapse instruments'} onClick={() => collapse(!collapsed)}>{collapsed ? '›' : '‹'}</button>
      </div>
      {!collapsed && <>
        <div className="flex gap-1">
          <select className="flex-1" aria-label="Workspace" value={board?.id ?? ''} onChange={e => {
            save({ active: e.target.value || undefined, boards });
            select(undefined);
            request(undefined);
          }}>
            <option value="">Docked</option>
            {boards.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
          {design && <button onClick={create} title="New freeform workspace">+ New</button>}
        </div>
        {design && board && <>
          <div className="flex gap-1">
            <input className="flex-1" key={board.id} aria-label="Workspace name" maxLength={80} defaultValue={board.name}
              onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
              onBlur={e => { const name = e.target.value.trim() || board.name; e.target.value = name; change({ name }); }} />
            <button aria-label="Remove workspace" onClick={() => request('board')}>−</button>
          </div>
          {confirm === 'board' && <div>Remove this layout and keep its instruments?
            <button onClick={() => { save({ boards: boards.filter(row => row !== board) }); request(undefined); }}>Remove layout</button>
            <button onClick={() => request(undefined)}>Cancel</button></div>}
          <p>Older editors can discard these layouts. Save a copy before downgrading.</p>
          <div className="flex gap-3">
            <label><input type="checkbox" checked={board.snap} onChange={() => change({ snap: !board.snap })} /> Snap 16 px</label>
            <label title={canSeparate ? '' : 'Separate overlapping instruments first, including hidden ones'}>
              <input type="checkbox" checked={board.overlap} disabled={board.overlap && !canSeparate}
                onChange={() => change({ overlap: !board.overlap })} /> Overlap
            </label>
          </div>
        </>}
        <h2>Instruments · {visible.length} visible</h2>
        <ul>{panels.map(p => {
          const here = !board || placements.has(p.id);
          const status = !here ? (design ? 'Place' : 'Other') : !shown(p) ? 'Hidden' : detached.has(p.id) ? 'Window' : 'Shown';
          return <li key={p.id} data-selected={p === active}>
            <button className="instrument-title" draggable={design && !!board} title={label(p) + ' · ' + p.id}
              onDragStart={e => e.dataTransfer.setData('application/x-studio-panel', p.id)}
              onClick={() => focus(p.id)}>{label(p)}</button>
            <button className="instrument-state" title={!here ? 'Place in Design' : shown(p) ? 'Hide instrument' : 'Show instrument'} data-on={shown(p)} disabled={!here && !design}
              aria-label={status + ' · ' + label(p)} onClick={() => toggle(p)}>{status}</button>
          </li>;
        })}</ul>
        {windows.blocked && <p role="alert">Allow popups to detach an instrument.</p>}
        {active && (design || instruments.has(active.id)) && <div className="instrument-actions">
          <h2>{label(active)}</h2>
          <div className="flex flex-wrap gap-1">
            {instruments.has(active.id) && <button onClick={() => detached.has(active.id)
              ? windows.close(active.id) : detach(active.id)}>
              {detached.has(active.id) ? 'Reattach' : 'Detach'}</button>}
            {design && <>
              {current && !current.hidden && <button onClick={() => move(current)}>Bring to front</button>}
              <button onClick={() => duplicate(active)}>Duplicate</button>
              {['series', 'series2d', 'histogram', 'waterfall'].includes(active.kind) &&
                <button onClick={() => editPlot(active.id)}>Plot style</button>}
              {current && <button onClick={() => change({ placements: board!.placements.filter(p => p !== current) })}>Unplace</button>}
              <button onClick={() => request('delete-' + active.id)}>Delete…</button>
            </>}
          </div>
          {design && confirm === 'delete-' + active.id && <div>Delete from every workspace?
            <button onClick={() => { setPanels(panels.filter(row => row !== active)); request(undefined); }}>Delete instrument</button>
            <button onClick={() => request(undefined)}>Cancel</button></div>}
        </div>}
        {design && <details><summary>＋ Add or bind instruments</summary>{authoring}</details>}
        <p className="mt-auto">{design ? board ? 'Drag a title or use arrows. Shift resizes. Alt moves one pixel.' :
          'Choose New for a freeform canvas. Edit split panes here.' : 'Operate · Geometry locked'}</p>
        {runtime.executionState === 'running' && <strong>Live settings · changes affect execution</strong>}
      </>}
    </aside>
    <div ref={host} className="min-w-0 flex-1">
      {board ? <Freeform key={board.id} board={board} instruments={canvas} selected={selected} select={select}
        design={design} move={move} drop={drop} detach={detach} /> : design ? docked(local, detach) :
        <ApplicationView panelEntries={local} layout={layout} mounted={instruments} onDetach={detach} locked {...runtime} />}
    </div>
    {windows.render((id, close) => <div className="flex h-full flex-col">
      <header className="instrument-bar"><span className="truncate">{instruments.get(id)?.title} · {runtime.executionState === 'running' ? 'Live settings' : 'Instrument'}</span>
        <button onClick={close}>Reattach</button></header>
      <div className="instrument-body">{instruments.get(id)?.content}</div>
    </div>)}
  </div>;
}
