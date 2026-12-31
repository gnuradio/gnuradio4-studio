import { useState } from 'react';
import type { BindingDeclaration } from '../../../sdk/extension';
import type { StudioDataPanelSpec, SavedPanelBinding, StudioPanelSpec } from '../graph-document/model/studio-workspace';
import { resolveBinding, type BindingGraph } from '../application/runtime/named-bindings';
import { panelExtension, panelExtensions, type ExtensionDefinition } from './model/panel-extensions';

const select = 'rounded border border-slate-600 bg-slate-950 px-2 py-1 text-sm';

function compatibleChoices(graph: BindingGraph, spec: BindingDeclaration) {
  const rows: { label: string; target: SavedPanelBinding }[] = [];
  if (spec.kind === 'variable') {
    for (const variable of graph.variables) {
      rows.push({ label: variable.name, target: { kind: 'variable', variableId: variable.id } });
    }
  } else {
    for (const node of graph.nodes) {
      if (spec.kind === 'measurement') {
        rows.push({ label: node.id, target: { kind: 'measurement', nodeId: node.id } });
      } else {
        for (const field of node.parameters) {
          rows.push({ label: node.id + ' · ' + field.label, target: { kind: 'parameter', nodeId: node.id, name: field.name } });
        }
      }
    }
  }
  return rows.filter(row => resolveBinding(graph, spec, row.target));
}

type Edit = {
  definition: ExtensionDefinition;
  nodeId: string;
  original?: StudioDataPanelSpec;
};

function BindingForm({ edit, graph, onSave, onClose }: {
  edit: Edit;
  graph: BindingGraph;
  onSave(bindings: Record<string, SavedPanelBinding>): void;
  onClose(): void;
}) {
  const { definition: view, nodeId, original } = edit;
  const [bindings, setBindings] = useState(original?.bindings ?? {});
  let complete = true;
  const rows = Object.entries(view.bindings).map(([name, spec]) => {
    const fixed = spec.kind === 'measurement' && spec.self ? spec.format : spec.kind === 'parameter' && spec.self;
    const target = bindings[name];
    const valid = resolveBinding(graph, spec, target, nodeId);
    if (!spec.optional && !valid) complete = false;
    const options = fixed ? [] : compatibleChoices(graph, spec);
    const index = options.findIndex(row => {
      const item = row.target;
      if (!target || item.kind !== target.kind) return false;
      if (item.kind === 'variable') return target.kind === 'variable' && item.variableId === target.variableId;
      if (target.kind === 'variable' || item.nodeId !== target.nodeId) return false;
      return item.kind !== 'parameter' || target.kind === 'parameter' && item.name === target.name;
    });
    return <label key={name} className="flex items-center justify-between gap-4">
      <span>{name} · {spec.kind === 'measurement' ? spec.format : (spec.type ?? spec.kind) + ' · ' + spec.access}
        {spec.optional ? ' (optional)' : ''}</span>
      {fixed ? <span>{nodeId}.{fixed}{!valid && ' · incompatible'}</span> :
        <select className={select} aria-label={name} value={index} onChange={event => {
          const choice = options[Number(event.target.value)];
          const next = { ...bindings };
          if (choice) next[name] = choice.target;
          else delete next[name];
          setBindings(next);
        }}>
          <option value="-1">{target && !valid ? 'Saved target unavailable' : options.length ? 'Choose target' : 'No compatible target'}</option>
          {options.map(({ label }, id) => <option key={id} value={id}>{label}</option>)}
        </select>}
    </label>;
  });
  return <dialog ref={element => { if (element && !element.open) element.showModal(); }} onCancel={onClose}
    className="min-w-96 max-w-[94vw] rounded-lg border border-slate-600 bg-slate-900 p-5 text-sm text-slate-100 backdrop:bg-black/60">
    <form className="flex flex-col gap-4" onSubmit={event => {
      event.preventDefault();
      if (complete) onSave(bindings);
    }}>
      <header><h2 className="text-base font-semibold">{view.title}{nodeId && ' · ' + nodeId}</h2>
        <p className="text-xs text-slate-300">{view.key}</p></header>
      {rows}
      <footer className="flex justify-end gap-2">
        <button className={select} type="button" onClick={onClose}>Cancel</button>
        <button className={select + ' disabled:opacity-40'} disabled={!complete}>
          {original ? 'Save bindings' : view.blockTypes ? 'Open editor' : 'Add panel'}
        </button>
      </footer>
    </form>
  </dialog>;
}

export function ExtensionAuthoring({ graph, selectedId, panels, onSave }: {
  graph: BindingGraph;
  selectedId?: string | null;
  panels?: StudioPanelSpec[];
  onSave(edit: Edit, bindings: Record<string, SavedPanelBinding>): void;
}) {
  const [edit, setEdit] = useState<Edit>();
  const node = graph.nodes.find(row => row.id === selectedId);
  const views = panels ? panelExtensions() : node ? panelExtensions(node.type) : [];
  function open(definition: ExtensionDefinition) {
    const nodeId = node?.id ?? '';
    const fields = Object.values(definition.bindings);
    // Optional rack meters must not turn opening a block into a setup wizard.
    if (nodeId && fields.every(field => field.optional ||
        (field.kind !== 'variable' && field.self && resolveBinding(graph, field, undefined, nodeId)))) {
      onSave({ definition, nodeId }, {});
    } else setEdit({ definition, nodeId });
  }
  const existing = (panels ?? []).flatMap(panel => {
    if (panel.kind === 'control' || !panel.bindings) return [];
    const definition = panelExtension(panel.visualizationId);
    return definition ? [{ definition, nodeId: panel.nodeId, original: panel }] : [];
  });
  const caption = panels ? 'Add application panel' : 'Open Custom Editor';
  if (!views.length && !existing.length && !edit) return null;
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    {views.length === 1 && <button className={select} title={views[0].key} onClick={() =>
      open(views[0])}>{caption} · {views[0].title}</button>}
    {views.length > 1 && <select aria-label={caption} className={select} value="" onChange={event => {
      const definition = views.find(view => view.key === event.target.value);
      if (definition) open(definition);
    }}>
      <option value="">{caption}…</option>
      {views.map(view => <option key={view.key} value={view.key}>{view.title} · {view.key}</option>)}
    </select>}
    {existing.length > 0 && <select aria-label="Edit panel bindings" className={select} value="" onChange={event =>
      setEdit(existing.find(row => row.original.id === event.target.value))}>
      <option value="">Edit panel bindings…</option>
      {existing.map(row => <option key={row.original.id} value={row.original.id}>
        {row.original.title ?? row.definition.title} · {row.nodeId || row.original.id}
      </option>)}
    </select>}
    {edit && <BindingForm graph={graph} edit={edit} onClose={() => setEdit(undefined)} onSave={bindings => {
      onSave(edit, bindings);
      setEdit(undefined);
    }} />}
  </div>;
}
