import { useInstrumentSurfaces } from './instrument-surfaces';
import { instrumentSize } from './model/instrument-sizing';
import { ControlPanelBuilder } from './control-panel-builder';
import { InstrumentPane } from '../../components/instrument-pane';
import { DesignGraph } from '../control-panels/design-graph';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useEditorStore } from '../graph-editor/store/editorStore';
import { allocateWorkspaceId, hasOverlap, type InstrumentWorkspace, type InstrumentWorkspaces, type WorkspaceMode, type StudioLayoutSpec, type Placement, type StudioPanelSpec } from '../graph-document/model/studio-workspace';
import { useInstrumentPlan } from '../application/plan-instruments';
import type { ApplicationViewProps } from '../application/application-view';
import { EditBindings, InstrumentLibrary, libraryDragType, type LibraryProps } from './instrument-library';
import { WorkspaceView } from './workspace-view';
import { instrumentLabel } from './model/panel-titles';
import { workspaceDockedLayout } from './model/layout';
import { applySplitDropToLayout, applySplitSizesToLayout, normalizeStudioLayoutSpec, type SplitDropPosition } from '../graph-document/model/studio-layout';
import { useInstrumentWindows } from './instrument-windows';
import { place, withPlacements } from '../graph-document/model/placement';
import { arrangeBoard, arrangeVisible, autoDockedLayout, duplicateInstrument, initialPlacements, insertInstrument } from './model/placements';
import { Freeform } from './freeform';
import { Confirmation, LayoutMenu, TabTools } from './workspace-tools';
import { WorkspaceTabs } from './workspace-tabs';
import { editorPanel, graphEditors, graphSinks, matchesInstrument, visualizationPanel, visualizationTitle } from './library-sources';
import { panelExtension } from './model/panel-extensions';
import { resolveVisualization } from './model/visualization-registry';
import './instruments.css';

type Props = Omit<ApplicationViewProps, 'board'> & {
  design: boolean;
  presentation?: boolean;
  draft?: import('../application/runtime/named-bindings').BindingGraph['draft'];
  transition?: string;
  library?: LibraryProps;
  editPlot(id: string): void;
  editControls?: Parameters<typeof useInstrumentPlan>[1]['editControls'];
  renameControlPanel(id: string, title: string): void;
};

type LibraryChoice = {
  key: string;
  point?: { x: number; y: number };
  dock?: { target: string; side: SplitDropPosition };
};

function dockTarget(event: DragEvent<HTMLDivElement>) {
  const pane = (event.target as Element).closest<HTMLElement>('[data-instrument]');
  if (!pane?.dataset.instrument) return;
  const rect = pane.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  const side: SplitDropPosition = Math.abs(x - .5) > Math.abs(y - .5)
    ? x < .5 ? 'left' : 'right' : y < .5 ? 'top' : 'bottom';
  return { target: pane.dataset.instrument, side };
}

export function Instruments({ draft, transition, design, presentation, library, renameControlPanel, editPlot, panelEntries, layout, ...runtime }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(false);
  const dimensions = () => [host.current?.clientWidth || 1024, host.current?.clientHeight || 720] as const;
  const authored = useEditorStore(state => state.workspaces);
  const [local, setLocal] = useState<InstrumentWorkspaces>();
  const [localLayout, setLocalLayout] = useState<StudioLayoutSpec>();
  const saved = presentation && local ? local : authored;
  useEffect(() => {
    if (!presentation) { setLocal(undefined); setLocalLayout(undefined); }
  }, [presentation]);
  const panels = useEditorStore(state => state.studioPanels);
  const nodes = useEditorStore(state => state.nodes);
  const sinks = library ? graphSinks(library, panels) : [];
  const byId = new Map(nodes.map(node => [node.instanceId, node]));
  const label = (panel: StudioPanelSpec) => instrumentLabel(panel, byId.get(panel.nodeId ?? '')?.blockTypeId);
  const inactive = (panel: StudioPanelSpec) => panel.kind !== 'control' &&
    (byId.get(panel.nodeId)?.executionMode ?? 'active') !== 'active';
  const setPanels = useEditorStore(state => state.setStudioPanels);
  const boards = saved?.boards ?? [];
  const board = boards.find(row => row.id === saved?.active);
  const floating = !!board && board.mode !== 'docked';
  const [highlight, setHighlight] = useState<LibraryChoice['dock']>();
  const [choice, choose] = useState<LibraryChoice>();
  const [adding, setAdding] = useState(false);
  const [query, search] = useState('');
  const picker = adding && design && !!library;
  function browse(open: boolean) {
    collapseDesign(false);
    setAdding(open);
    search('');
    choose(undefined);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(
      open ? '.instrument-nav input[type=search]' : '.instrument-nav .add-instrument')?.focus());
  }
  const [selected, select] = useState<string>();
  const [designCollapsed, collapseDesign] = useState(false);
  const [operateCollapsed, collapseOperate] = useState(true);
  const collapse = design ? collapseDesign : collapseOperate;
  const [confirm, request] = useState<string>();
  const placements = new Map(board?.placements.map(row => [row.panelId, row]));
  const shown = (p: StudioPanelSpec) => board ? placements.get(p.id)?.hidden === false : p.visible;
  const editors = library ? graphEditors(library.graph, panels, shown) : [];
  const [layoutError, setLayoutError] = useState<string>();
  const [editing, setEditing] = useState(false);
  const idle = Boolean(draft);
  useEffect(() => { if (!design || !idle) setEditing(false); }, [design, idle]);
  const preview = draft && { ...draft, readOnly: !design || !editing };
  const graph = preview && { nodes: library?.graph.nodes ?? [], draft: preview };
  const visible = panelEntries.filter(entry => shown(entry.panel)).map(entry =>
    preview && entry.graph && !entry.graph.session ? { ...entry, graph: { ...entry.graph, draft: preview } } : entry);
  const windows = useInstrumentWindows<string>(id => visible.some(entry => entry.panel.id === id));
  const collapsed = presentation || (design ? designCollapsed : operateCollapsed);
  const detached = new Map(windows.active.map(row => [row.id, row.child]));
  const save = (next: InstrumentWorkspaces) => presentation ? setLocal(next) : useEditorStore.setState({ workspaces: next });
  function change(patch: Partial<InstrumentWorkspace>) {
    if (board) save({ ...saved, boards: boards.map(row => row === board ? { ...board, ...patch } : row) });
  }
  function switchWorkspace(active?: string) {
    setFit(false);
    save({ ...saved, active, boards });
    setAdding(false);
    search('');
    choose(undefined);
    select(undefined);
    request(undefined);
    setLayoutError(undefined);
  }
  function initialBoard(name: string, mode: WorkspaceMode, includeHidden = false): InstrumentWorkspace {
    const source = includeHidden ? panels.map(p => ({ ...p, visible: true })) : [];
    const rows = initialPlacements(source, ...dimensions());
    const hidden = new Set(panels.filter(p => !p.visible).map(p => p.id));
    const initial = {
      id: allocateWorkspaceId('workspace', boards), name, mode, snap: true, overlap: true,
      placements: rows.map(p => ({ ...p, hidden: hidden.has(p.panelId) })),
    };
    return { ...initial, dockedLayout: workspaceDockedLayout(initial, layout) };
  }
  function create(name: string, mode: WorkspaceMode) {
    let index = boards.length + 1;
    while (boards.some(row => row.name === 'Tab ' + index)) index++;
    const next = initialBoard(name || 'Tab ' + index, mode);
    save({ ...saved, active: next.id, boards: [...boards, next] });
    setAdding(false);
    search('');
    choose(undefined);
    select(undefined);
    request(undefined);
    setLayoutError(undefined);
  }
  function rename(name: string) {
    if (board) change({ name });
    else if (name !== 'Default') {
      const first = initialBoard(name, 'docked', true);
      save({ version: 2, active: first.id, boards: [first, ...boards] });
    }
  }
  function switchMode(mode: WorkspaceMode) {
    if (mode === (floating ? 'floating' : 'docked')) return;
    if (board) {
      change({ mode, dockedLayout: board.dockedLayout ?? workspaceDockedLayout(board, layout) });
    } else {
      const first = initialBoard('Default', mode, true);
      save({ version: 2, active: first.id, boards: [first, ...boards] });
    }
  }
  function removeBoard() {
    const remaining = boards.filter(row => row !== board);
    save(saved?.version === 2 && remaining.length
      ? { version: 2, active: remaining[0].id, boards: remaining }
      : { autoShowSinks: saved?.autoShowSinks, boards: remaining });
    request(undefined);
    select(undefined);
  }
  function saveLayout(next: StudioLayoutSpec) {
    if (board) change({ dockedLayout: next });
    else if (presentation) setLocalLayout(next);
    else useEditorStore.getState().setStudioLayout(next);
  }
  function detach(id: string) {
    const instrument = instruments.get(id);
    if (!instrument) return;
    select(id);
    if (!windows.open(id, instrument.title, id, instrumentSize(panels.find(p => p.id === id)!))) collapse(false);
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
  function drop(id: string) {
    if (!board || !panels.some(p => p.id === id)) return;
    windows.close(id);
    setFit(false);
    change(insertInstrument(board, panels.find(p => p.id === id)!, ...dimensions()));
    select(id);
    requestAnimationFrame(() => focus(id));
  }
  function toggle(p: StudioPanelSpec) {
    if (!board) {
      setPanels(panels.map(row => row === p ? { ...p, visible: !p.visible } : row));
      if (!p.visible) requestAnimationFrame(() => focus(p.id));
    } else if (!placements.has(p.id)) {
      if (design) drop(p.id);
    } else {
      // Visibility alone never raises, snaps or moves a saved rectangle.
      change({ placements: board.placements.map(row => row.panelId === p.id ? { ...row, hidden: !row.hidden } : row) });
      if (!shown(p)) requestAnimationFrame(() => focus(p.id));
    }
  }
  function duplicate(p: StudioPanelSpec) {
    const copy = duplicateInstrument(p, panels, label(p));
    setPanels([...panels, copy]);
    added(copy.id);
    requestAnimationFrame(() => focus(copy.id));
  }
  function removeFromTab(id: string) {
    windows.close(id);
    const source = board ?? initialBoard('Default', 'docked', true);
    const next = withPlacements(source, source.placements.filter(p => p.panelId !== id));
    if (board) change(next);
    else save({ version: 2, active: next.id, boards: [next, ...boards] });
    select(undefined);
  }
  function arrange() {
    setFit(false);
    const [width, height] = dimensions();
    const list = visible.map(entry => entry.panel);
    const error = 'Too many instruments to fit. Hide some instruments first.';
    if (board) {
      const next = arrangeVisible(board, list, width, height);
      if (!next) return setLayoutError(error);
      change(next);
    } else {
      const rows = initialPlacements(list, width, height, true);
      if (rows.length !== list.length) return setLayoutError(error);
      saveLayout(autoDockedLayout(rows, panels.map(p => p.id)));
    }
    setLayoutError(undefined);
    host.current?.querySelector('.instrument-viewport')?.scrollTo(0, 0);
  }
  function clearLayout() {
    if (board) change({ placements: board.placements.map(p => ({ ...p, hidden: true })) });
    else setPanels(panels.map(panel => ({ ...panel, visible: false })));
    select(undefined);
    request(undefined);
    setLayoutError(undefined);
  }
  function populate() {
    const all = [...panels];
    const available = panelEntries.map(entry => entry.panel);
    for (const { panel, view, node } of editors) {
      if (!panel) all.push(editorPanel(all, view, node.id));
    }
    for (const { node, panels: views, quickView } of sinks) {
      if (!views.length && node.stream && quickView && (node.executionMode ?? 'active') === 'active') {
        all.push(visualizationPanel(all, node, quickView));
      }
    }
    available.push(...all.slice(panels.length));
    if (!available.length) return;
    setFit(false);
    const [width, height] = dimensions();
    const error = 'Too many instruments to fit. Place individual instruments instead.';
    if (board) {
      const next = arrangeBoard(board, available, width, height);
      if (!next) return setLayoutError(error);
      if (all.length !== panels.length) setPanels(all);
      change(next);
    } else {
      const ids = new Set(available.map(p => p.id));
      const rows = initialPlacements(available.map(p => ({ ...p, visible: true })), width, height, true);
      if (rows.length !== available.length) return setLayoutError(error);
      setPanels(all.map(p => ({ ...p, visible: ids.has(p.id) })));
      saveLayout(autoDockedLayout(rows, all.map(p => p.id)));
    }
    select(undefined);
    request(undefined);
    setLayoutError(undefined);
    host.current?.querySelector('.instrument-viewport')?.scrollTo(0, 0);
  }
  function activate(target: LibraryChoice) {
    if (!target.key.startsWith('panel:')) return choose(target);
    const panel = panels.find(p => p.id === target.key.slice(6));
    if (!panel || inactive(panel)) return;
    if (target.point || target.dock) windows.close(panel.id);
    if (!shown(panel)) toggle(panel);
    added(panel.id, target);
  }
  function libraryDrop(event: DragEvent<HTMLDivElement>) {
    const key = event.dataTransfer.getData(libraryDragType);
    if (!design || !library || !key) return;
    event.preventDefault();
    setHighlight(undefined);
    const viewport = host.current?.querySelector('.instrument-viewport');
    const target: LibraryChoice = { key };
    if (floating && viewport && !fit) {
      const rect = viewport.getBoundingClientRect();
      target.point = {
        x: event.clientX - rect.left + viewport.scrollLeft,
        y: event.clientY - rect.top + viewport.scrollTop,
      };
    } else if (!floating) target.dock = dockTarget(event);
    activate(target);
  }
  function added(id: string, target = choice) {
    // Read the new membership after adding or restoring a saved instrument.
    const state = useEditorStore.getState();
    const latest = state.workspaces?.boards.find(row => row.id === state.workspaces?.active);
    const inserted = state.studioPanels.find(p => p.id === id);
    const fresh = latest && inserted && !placements.has(id);
    const positioned = fresh ? insertInstrument(latest, inserted, ...dimensions(), target?.point) : latest;
    if (fresh) setFit(false);
    const dock = target?.dock;
    if (dock) {
      const ids = latest ? latest.placements.map(p => p.panelId) : [...new Set([...members, id])];
      const tree = normalizeStudioLayoutSpec(latest?.dockedLayout ?? split, ids);
      const next = applySplitDropToLayout(tree, id, dock.target, dock.side, ids);
      if (positioned) change({ ...positioned, dockedLayout: next });
      else state.setStudioLayout(next);
    } else if (positioned && fresh) change(positioned);
    else if (latest && target?.point) change(place(latest, id, target.point));
    choose(undefined);
    setAdding(false);
    search('');
    select(id);
    requestAnimationFrame(() => focus(id));
  }
  const active = panels.find(p => p.id === selected);
  const current = active && placements.get(active.id);
  const canSeparate = !design || !board?.overlap ||
    !hasOverlap(board.placements);
  function addControls(id: string) {
    select(id);
    browse(false);
    choose({ key: 'append-panel' });
  }
  const { editControls } = runtime;
  const instruments = useInstrumentPlan(visible, {
    ...runtime,
    editControls: editControls && library ? id => ({
      ...editControls(id), onAddControls: () => addControls(id),
    }) : editControls,
  });
  const split = board && !floating ? workspaceDockedLayout(board, layout) : presentation && localLayout ? localLayout : layout;
  const members = board ? board.placements.map(p => p.panelId) : panelEntries.map(entry => entry.panel.id);
  const { slots: canvas, views } = useInstrumentSurfaces(
    new Map([...instruments].filter(([id]) => !detached.has(id))), select);
  const here = (p: StudioPanelSpec) => !board || placements.has(p.id);
  const matches = !query.trim() ? panels : panels.filter(p => {
    const type = byId.get(p.nodeId ?? '')?.blockTypeId;
    const view = type && p.kind !== 'control' && resolveVisualization(type, p);
    const alias = p.kind === 'control' ? 'control panel' :
      panelExtension(p.visualizationId)?.title ?? (view ? visualizationTitle(view) : p.visualizationId);
    return matchesInstrument(query, label(p), p.nodeId, alias, p.id);
  });
  const titles = new Map<string, number>();
  for (const panel of panels) {
    const title = label(panel);
    titles.set(title, (titles.get(title) ?? 0) + 1);
  }
  function rows(items: StudioPanelSpec[]) {
    if (!items.length) return null;
    return <ul key="saved-instruments">{items.map(p => {
      const disabled = inactive(p);
      const title = label(p);
      const empty = p.kind === 'control' && !p.widgets.length;
      const key = 'panel:' + p.id;
      const verb = !here(p) ? 'Add' : !shown(p) ? 'Show' : picker ? 'Select' : 'Hide';
      const action = verb === 'Add' ? 'Add ' + title + ' to tab' : verb + ' ' + title;
      const unavailable = p.kind !== 'control' && (p.bindings ? !panelExtension(p.visualizationId)
        : p.bindingId && !resolveVisualization(byId.get(p.nodeId)?.blockTypeId ?? '', p));
      const detail = disabled ? 'Inactive block' : unavailable ? 'Extension unavailable' : empty ? 'No controls' :
        picker && shown(p) ? 'Already on this tab' : detached.has(p.id) ? 'Detached' : here(p) && !shown(p) ? 'Hidden' :
        (titles.get(title) ?? 0) > 1 ? p.nodeId || p.id : undefined;
      return <li key={p.id} data-panel={p.id} data-selected={!picker && p === active}>
        <button className="instrument-title" draggable={design && !disabled}
          title={[title, p.nodeId, p.id].filter(Boolean).join(' · ')}
          onDragStart={e => e.dataTransfer.setData(libraryDragType, key)}
          onClick={() => picker && !disabled ? activate({ key }) : focus(p.id)}>
          {title}{detail && <small>{detail}</small>}
        </button>
        {!disabled && <button className="instrument-state" title={action} data-on={shown(p)}
          aria-label={action} onClick={() => verb === 'Hide' ? toggle(p) : activate({ key })}>{verb}</button>}
      </li>;
    })}</ul>;
  }
  const onTab = matches.filter(p => here(p) && (design || !inactive(p)));
  const other = matches.filter(p => !here(p));
  const hidden = panels.some(p => here(p) && !shown(p));
  const activeTabs = active ? boards.filter(b => b.placements.some(p => p.panelId === active.id)).length +
    (saved?.version ? 0 : 1) : 0;
  const openPicker = () => browse(true);
  return <DesignGraph.Provider value={graph}><div className="flex h-full min-w-0" onDragEnd={() => setHighlight(undefined)}>
    <aside aria-label="Instruments" className="instrument-nav" hidden={collapsed}
      onKeyDown={event => {
        if ((event.target as Element).closest('dialog')) return;
        if (event.key === 'Enter' && (event.target as Element).matches('input[type=search]')) {
          event.preventDefault();
          event.currentTarget.querySelector<HTMLButtonElement>('.instrument-title, [data-library]')?.focus();
          return;
        }
        if (event.key !== 'Escape') return;
        if (query) search('');
        else if (picker) browse(false);
        else select(undefined);
      }}>
      {!collapsed && <>
        <div className="flex items-center gap-1">
          {design ? picker
            ? <button className="flex-1 text-left" onClick={() => browse(false)}>‹ Back to instruments</button>
            : <button className="add-instrument instrument-primary flex-1" disabled={!library}
              aria-label="Add Instrument" onClick={openPicker}>+ Add Instrument</button>
            : <h2 className="flex-1">Instruments</h2>}
          <button aria-label="Collapse instruments" title="Collapse instruments" onClick={() => collapse(true)}>‹</button>
        </div>
        <input type="search" aria-label="Search instruments" placeholder={picker ? 'Find by name or source' : 'Search instruments'}
          value={query} onChange={e => search(e.target.value)} />
        {picker ? <InstrumentLibrary {...library} selected={choice?.key} query={query}
          savedRows={rows(matches.filter(p => (query.trim() || !shown(p)) && !inactive(p)))}
          choose={key => key ? activate({ key }) : choose(undefined)} added={added} /> : <>
          <div className="instrument-section"><h2>On this tab</h2><span>{visible.length} visible</span></div>
          {rows(onTab) ?? <p>{query ? 'No matches on this tab.' : 'No instruments yet.'}</p>}
          {design && other.length > 0 && <>
            <div className="instrument-section"><h2>Other saved instruments</h2></div>
            {rows(other)}
          </>}
          {query && design && <button onClick={() => setAdding(true)}>Search Add Instrument →</button>}
          {windows.blocked && <p role="alert">Allow popups to detach an instrument.</p>}
          {active && (design || instruments.has(active.id)) && <section className="instrument-actions" aria-label="Instrument actions">
            {design && active.kind === 'control' ?
              <input key={active.id} aria-label="Control panel name" defaultValue={active.title ?? ''} placeholder="Controls"
                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                onBlur={e => renameControlPanel(active.id, e.currentTarget.value)} /> : <h2>{label(active)}</h2>}
            <div className="flex flex-wrap gap-1">
              {instruments.has(active.id) && <button onClick={() => detached.has(active.id)
                ? windows.close(active.id) : detach(active.id)}>
                {detached.has(active.id) ? 'Reattach' : 'Detach'}</button>}
              {design && <>
                {library && active.kind === 'control' && <button onClick={() => addControls(active.id)}>Add controls…</button>}
                {library && active.kind !== 'control' && <EditBindings key={active.id} panel={active} graph={library.graph} />}
                {floating && current && !current.hidden && <button onClick={() => move(current)}>Bring to front</button>}
                {['series', 'series2d', 'histogram', 'waterfall'].includes(active.kind) &&
                  <button onClick={() => editPlot(active.id)}>Plot style</button>}
                <button title="New instrument with its own configuration and the same initial sources"
                  onClick={() => duplicate(active)}>Create independent copy</button>
                {here(active) && <button onClick={() => removeFromTab(active.id)}>Remove from tab</button>}
                <button className="instrument-danger" onClick={() => request('delete-' + active.id)}>Delete from document…</button>
              </>}
            </div>
            {design && active.kind !== 'control' && (active.linkGroup ||
              ['builtin.spectrum', 'builtin.waterfall'].includes(active.visualizationId) ||
              Object.values(active.bindings ?? {}).some(b => b.kind === 'measurement')) &&
              <label className="block text-xs">
                {active.bindings ? 'Selection group' : 'Frequency group'}
                <select className="ml-2 rounded border bg-panel p-1" aria-label="Link group" value={active.linkGroup ?? ''}
                  onChange={event => setPanels(panels.map(p => p === active ?
                    { ...p, linkGroup: event.target.value || undefined } : p))}>
                  <option value="">Independent</option>
                  {Array.from('ABCDEFGH', group => <option key={group}>{group}</option>)}
                </select>
                <span className="block mt-1">{active.bindings
                  ? 'Requires a view that supports cell linking. Run both views on the same stream with matching coordinates and dimensions.'
                  : 'Shares X zoom and cursor only. Match the Hz reference, bin count and grid edges. Different FFT grids stay independent.'}</span>
                {active.linkGroup && <span className="block mt-1">Assigned to {active.linkGroup} · {
                  panels.filter(p => p.kind !== 'control' && p.linkGroup === active.linkGroup).map(label).join(', ')}</span>}
              </label>}
            {design && <p className="text-xs break-words">
              {activeTabs > 1 && 'Configuration shared across ' + activeTabs + ' tabs. '}
              Copies share settings, with independent views.
            </p>}
            {design && <details key={'details-' + active.id} className="text-xs break-all">
              <summary>Instrument ID</summary>{active.id}
            </details>}
            {design && confirm === 'delete-' + active.id && <Confirmation title="Delete from document?"
              action="Delete instrument" destructive close={() => request(undefined)}
              accept={() => {
                windows.close(active.id);
                setPanels(panels.filter(row => row !== active));
                request(undefined);
                select(undefined);
              }}>
              Delete “{label(active)}” and its saved configuration and connections?
              {activeTabs > 0 && ' This removes it from ' + (activeTabs === 1 ? 'one tab.' : 'all ' + activeTabs + ' tabs where it appears.')}
              {' '}The graph and its streams stay unchanged.
            </Confirmation>}
          </section>}
        </>}
        {design && library && (choice?.key === 'new-panel' || (choice?.key === 'append-panel' && active?.kind === 'control')) &&
          <ControlPanelBuilder graph={library.graph} nodes={library.nodes}
            panel={choice.key === 'append-panel' && active?.kind === 'control' ? active : undefined}
            close={() => choose(undefined)} saved={added} />}
      </>}
    </aside>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="instrument-strip">
        {!presentation && collapsed && <button className="instrument-show" aria-label="Show instruments" title="Show instruments"
          onClick={() => collapse(false)}>☰ Instruments</button>}
        <WorkspaceTabs workspaces={saved} active={saved?.active} onChange={switchWorkspace} />
        {design && <TabTools name={board?.name ?? 'Default'} create={create} rename={rename}
          remove={board && (!saved?.version || boards.length > 1) ? removeBoard : undefined} />}
        <span className="instrument-source" role="status">
          {transition ?? (draft ? editing && design ? 'Editing graph' : 'Authored' :
            runtime.executionState === 'running' ? 'Live settings' : 'Offline')}
        </span>
        {draft && design && <button className="instrument-edit" aria-pressed={editing}
          title="Edit graph literals. Expressions stay read only." onClick={() => setEditing(!editing)}>
          {editing ? 'Done' : 'Edit graph'}</button>}
        {floating && canvas.size > 0 && <button className="instrument-edit" aria-pressed={fit}
          title="Fit all visible frames without changing saved positions" onClick={() => setFit(!fit)}>
          {fit ? '100%' : 'Fit'}</button>}
        {!presentation && <LayoutMenu>
          {detached.size > 0 && <button onClick={() => detached.forEach((_, id) => windows.close(id))}>
            Reattach all ({detached.size})</button>}
          <div className="instrument-modes" role="group" aria-label="Tab layout">
            <button aria-pressed={!floating} onClick={() => switchMode('docked')}>Docked</button>
            <button aria-pressed={floating} onClick={() => switchMode('floating')}>Floating</button>
          </div>
          {design && <>
            {floating && <div className="flex gap-3">
              <label><input type="checkbox" checked={board.snap} onChange={() => change({ snap: !board.snap })} /> Snap 16 px</label>
              <label title={canSeparate ? '' : 'Separate overlapping instruments first, including hidden ones'}>
                <input type="checkbox" checked={board.overlap} disabled={board.overlap && !canSeparate}
                  onChange={() => change({ overlap: !board.overlap })} /> Overlap
              </label>
            </div>}
            <button disabled={!visible.length} onClick={arrange}>Arrange visible instruments</button>
            <button disabled={!library || (!panelEntries.length && !editors.length && !sinks.some(s => s.node.stream && s.quickView))}
              onClick={() => request('populate')}>Populate tab…</button>
            <button disabled={!panels.some(shown)} onClick={clearLayout}>Hide all on tab</button>
          </>}
          <p>{floating ? 'Drag a title or use arrows to move. Drag a corner or use Shift + arrows to resize.' :
            'Drag a title to another pane’s edge to dock. Drag a divider to resize.'}</p>
          {design && board && <p>Older versions may discard tab layouts. Save a copy first.</p>}
        </LayoutMenu>}
      </div>
      {design && confirm === 'populate' && <Confirmation title="Populate this tab?" action="Populate tab"
        close={() => request(undefined)} accept={() => { request(undefined); populate(); }}>
        Show and arrange all available instruments here, including hidden ones. This also creates missing block editors
        and default views for configured streams. Other tabs keep their layouts.
      </Confirmation>}
      {layoutError && <p role="alert">{layoutError}</p>}
      <div ref={host} className="relative min-h-0 min-w-0 flex-1"
        onPointerDownCapture={event => {
          const id = (event.target as Element).closest<HTMLElement>('[data-instrument]')?.dataset.instrument;
          if (id && !floating) select(id);
        }}
        onFocusCapture={event => {
          const id = event.target.closest<HTMLElement>('[data-instrument]')?.dataset.instrument;
          if (id && !floating) select(id);
        }} onDrop={libraryDrop}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHighlight(undefined);
        }}
        onDragOver={event => {
          if (design && library && event.dataTransfer.types.includes(libraryDragType)) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
            const next = floating ? undefined : dockTarget(event);
            if (next?.target !== highlight?.target || next?.side !== highlight?.side) setHighlight(next);
          }
        }}>
        {design && !canvas.size && <div className="instrument-empty">
          <strong>{detached.size ? "Instruments are detached" : hidden ? "No visible instruments" : "Start with an instrument"}</strong>
          <span>{detached.size ? "Select a window in Instruments to reattach it." : hidden ? "Choose Show in Instruments to restore a hidden item." : "Drag a saved instrument here or choose one to add."}</span>
          {!picker && <button disabled={!library} onClick={openPicker}>Add Instrument</button>}
        </div>}
        {floating ? <Freeform key={board.id} board={board} fit={fit} instruments={canvas} selected={selected} select={select}
          design={design} move={move} detach={detach} /> :
          <WorkspaceView design={design} layout={split} onDetach={detach} mounted={canvas} highlight={highlight}
            onSplitDrop={(from, to, side) => saveLayout(applySplitDropToLayout(split, from, to, side, members))}
            onSplitSizesChange={(path, sizes) => saveLayout(applySplitSizesToLayout(split, path, sizes, members))} />}
      </div>
    </div>
    {views}
    {windows.render((id, close) => <div className="flex h-full flex-col">
      <InstrumentPane title={<span className="truncate">{instruments.get(id)?.title} · {transition ?? (draft ? editing && design ? 'Editing graph' : 'Authored' : runtime.executionState === 'running' ? 'Live settings' : 'Offline')}</span>}
        action={<button title="Return to the tab. The instrument and execution are kept." onClick={close}>Reattach</button>}>
        {instruments.get(id)?.content}
      </InstrumentPane>
    </div>)}
  </div></DesignGraph.Provider>;
}
