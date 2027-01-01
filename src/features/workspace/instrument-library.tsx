import { useState, type ReactNode } from 'react';
import type { BindingGraph } from '../application/runtime/named-bindings';
import type { StudioDataPanelSpec } from '../graph-document/model/studio-workspace';
import { useEditorStore } from '../graph-editor/store/editorStore';
import { BindingForm } from './extension-authoring';
import { resolveRoles } from '../application/runtime/block-roles';
import { panelExtension, panelExtensions } from './model/panel-extensions';
import { visualizationLibrary } from './model/visualization-registry';
import { addControl, availableExtensions, controlFields, matchesInstrument, unsavedSources, editorPanel, visualizationSources, visualizationTitle, type ControlKind, type ProducerProps } from './library-sources';
import { VisualizationAuthoring, type AddVisualization } from './visualization-authoring';

export const libraryDragType = 'application/x-studio-library';

export type LibraryProps = ProducerProps & {
  graph: BindingGraph;
  graphEditable: boolean;
  addVisualization(...args: Parameters<AddVisualization>): string;
};

const controls = [
  ['number', 'Number'], ['slider', 'Slider'], ['boolean', 'Switch'],
] as const;
function InstrumentDialog({ title, close, children, ownActions }: { title: string; close(): void; children: ReactNode; ownActions?: boolean }) {
  return <dialog className="instrument-dialog" aria-label={title} onCancel={close}
    ref={element => { if (element && !element.open) element.showModal(); }}>
    <h3 className="mb-3 text-base font-semibold">{title}</h3>
    {children}
    {!ownActions && <button className="mt-3" type="button" onClick={close}>Close</button>}
  </dialog>;
}

function ControlForm({ fields, kind, added, close }: {
  fields: ReturnType<typeof controlFields>;
  kind: ControlKind;
  close(): void;
  added(id: string): void;
}) {
  const [key, setKey] = useState(fields[0]?.key);
  const field = fields.find(row => row.key === key);
  return <form className="flex flex-col gap-4" onSubmit={event => {
    event.preventDefault();
    if (field) added(addControl(field, kind));
  }}>
    <label>Graph setting
      <select aria-label="Control setting" value={key} onChange={event => setKey(event.target.value)}>
        {fields.map(row => <option key={row.key} value={row.key}>{row.nodeId} · {row.parameter.name}</option>)}
      </select>
    </label>
    <div className="view-actions"><button type="button" onClick={close}>Cancel</button>
      <button className="instrument-primary" disabled={!field}>Add control</button>
    </div>
  </form>;
}

export function EditBindings({ panel, graph }: { panel: StudioDataPanelSpec; graph: BindingGraph }) {
  const [editing, setEditing] = useState(false);
  const definition = panelExtension(panel.visualizationId);
  if (!definition || !panel.bindings) return null;
  return <>
    <button onClick={() => setEditing(true)}>Edit connections…</button>
    {editing && <BindingForm graph={graph} edit={{ definition, nodeId: panel.nodeId, original: panel }}
      onClose={() => setEditing(false)} onSave={bindings => {
        const { studioPanels, setStudioPanels } = useEditorStore.getState();
        setStudioPanels(studioPanels.map(p => p.id === panel.id ? { ...panel, bindings } : p));
        setEditing(false);
      }} />}
  </>;
}

export function InstrumentLibrary({ selected, choose, added, query, savedRows, ...props }: LibraryProps & {
  selected?: string;
  choose(key?: string): void;
  added(id: string): void;
  query: string;
  savedRows: ReactNode;
}) {
  const panels = useEditorStore(state => state.studioPanels);
  const { graph, nodes } = props;
  const close = () => choose();
  const extensions = availableExtensions(graph, panels);
  const missing = panelExtensions().filter(view => view.roles && matchesInstrument(query, view.title, view.key))
    .flatMap(view => resolveRoles(graph, view, {}).filter(row => !row.optional && !row.candidates.length)
      .map(row => <p key={view.key + '/' + row.key} className="text-xs break-words">
        {view.title} · {row.role.title} · {row.issue}
      </p>));
  const extension = extensions.find(item => item.key === selected);
  const views = [...visualizationLibrary()].map(([key, view]) => ({
    key: 'view:' + key, title: visualizationTitle(view), producers: unsavedSources(props, key, panels),
  })).filter(item => item.producers.length);
  const view = views.find(item => item.key === selected);
  const sources = visualizationSources(props);
  const widgets = controls.map(([kind, title]) => ({ kind, title, fields: controlFields(graph, nodes, kind) }))
    .filter(item => item.fields.length);
  const widget = widgets.find(item => item.kind === selected);

  function item(key: string, title: string, subtitle?: string, keywords?: string) {
    if (!matchesInstrument(query, title, subtitle, keywords)) return null;
    return <button type="button" className="library-item" data-library={key} key={key}
      draggable onClick={() => choose(key)}
      onDragStart={event => {
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData(libraryDragType, key);
      }}>
      <span>{title}{subtitle && <small>{subtitle}</small>}</span><span aria-hidden>+</span>
    </button>;
  }
  const groups = [
    { title: 'From this graph', items: extensions.filter(e => e.automatic).map(e =>
      item(e.key, e.view.title, e.nodeId, 'block editor')) },
    { title: 'Saved instruments', items: [savedRows] },
    { title: 'Controls', items: [item('new-panel', 'Custom control panel', 'Group settings and variables', 'new'),
      ...widgets.map(w => item(w.kind, w.title, undefined, 'control'))] },
    { title: 'Visualizations', items: views.map(v => {
      const ids = v.producers.map(p => p.node.instanceId);
      return item(v.key, v.title, ids.length === 1 ? ids[0] : ids.length + ' sources',
        v.producers.map(p => p.node.instanceId + ' ' + p.node.displayName).join(' '));
    }) },
    { title: 'Editors & application panels', items: extensions.filter(e => !e.automatic).map(e =>
      item(e.key, e.view.title, e.nodeId || 'Application panel', e.nodeId ? 'block editor' : '')) },
  ].filter(g => g.items.some(Boolean));
  return <section aria-label="Add Instrument" className="instrument-library">
    {groups.map(g => <section key={g.title}><h2>{g.title}</h2>{g.items}</section>)}
    {missing.length > 0 && <details><summary>Unavailable application panels</summary>{missing}</details>}
    {!groups.length && !missing.length && <p>No matches. Try a block name or clear the search.</p>}
    {sources.length > 0 && !query && <details><summary>Advanced settings</summary>
      <button className="library-item" onClick={() => choose('contracts')}>Transport contracts…</button>
    </details>}
    {selected === 'contracts' && <InstrumentDialog title="Transport contracts" close={close}>
      <VisualizationAuthoring {...props} producers={sources} />
    </InstrumentDialog>}
    {view && <InstrumentDialog ownActions title={view.title} close={close}>
      <VisualizationAuthoring {...props} onCancel={close} selection={view.key.slice(5)} producers={view.producers}
        onAdd={(...args) => added(props.addVisualization(...args))} />
    </InstrumentDialog>}
    {widget && <InstrumentDialog ownActions title={widget.title} close={close}>
      <ControlForm close={close} fields={widget.fields} kind={widget.kind} added={added} />
    </InstrumentDialog>}
    {extension && <BindingForm graph={graph} owners={extension.nodeId
      ? graph.nodes.filter(n => n.id === extension.nodeId) : undefined}
      edit={{ definition: extension.view, nodeId: extension.nodeId }}
      onClose={close} onSave={(bindings, nodeId) => {
        const { studioPanels, setStudioPanels } = useEditorStore.getState();
        const panel = editorPanel(studioPanels, extension.view, nodeId, bindings);
        setStudioPanels([...studioPanels, panel]);
        added(panel.id);
      }} />}
  </section>;
}
