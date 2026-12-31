import { useState } from 'react';
import type { BindingGraph } from '../application/runtime/named-bindings';
import { addEmptyControlPanelToPanels, appendPanelControls, buildControlWidgetDraft,
  getCompatibleControlWidgetInputKinds } from '../control-panels/control-panel-authoring';
import type { StudioControlPanelSpec, StudioControlWidgetSpec, StudioControlWidgetInputKind } from '../graph-document/model/studio-workspace';
import type { EditorGraphNode } from '../graph-editor/model/types';
import { useEditorStore } from '../graph-editor/store/editorStore';
import { controlFields } from './library-sources';

type Draft = Omit<StudioControlWidgetSpec, 'id'>;
type Choice = { key: string; source: string; widget: Draft; kinds: StudioControlWidgetInputKind[] };
const names = { number: 'Number', slider: 'Slider', boolean: 'Switch', text: 'Text', enum: 'Menu' };

export function panelChoices(graph: BindingGraph, nodes: readonly EditorGraphNode[], panel?: StudioControlPanelSpec) {
  const used = new Set(panel?.widgets.map(({ binding }) => binding.kind === 'variable'
    ? JSON.stringify([binding.variableName]) : JSON.stringify([binding.nodeId, binding.parameterName])));
  const choices: Choice[] = controlFields(graph, nodes).map(field => ({
    key: field.key,
    source: field.nodeId + ' · ' + field.parameter.name,
    widget: { ...buildControlWidgetDraft(field), label: field.nodeId + ' · ' + field.parameter.name },
    kinds: getCompatibleControlWidgetInputKinds(field.parameter),
  }));
  for (const { name, writable, value } of graph.variables) {
    if (!writable || value == null) continue;
    const widget = buildControlWidgetDraft({ variableName: name, initialValue: value });
    choices.push({ key: JSON.stringify([name]), source: 'Variable · ' + name, widget,
      kinds: widget.inputKind === 'number' ? ['number', 'slider'] : [widget.inputKind] });
  }
  return choices.filter(item => !used.has(item.key));
}

export function ControlPanelBuilder({ graph, nodes, panel, close, saved }: {
  graph: BindingGraph;
  nodes: readonly EditorGraphNode[];
  panel?: StudioControlPanelSpec;
  close(): void;
  saved(id: string): void;
}) {
  const [title, setTitle] = useState('');
  const [filter, setFilter] = useState('');
  const [chosen, setChosen] = useState(new Map<string, Draft>());
  const choices = panelChoices(graph, nodes, panel);
  const available = new Map(choices.map(item => [item.key, item]));
  const valid = [...chosen].every(([key, widget]) => available.get(key)?.kinds.includes(widget.inputKind));
  const matches = choices.filter(item => item.source.toLowerCase().includes(filter.trim().toLowerCase()));

  function update(key: string, widget?: Draft) {
    setChosen(current => {
      const next = new Map(current);
      if (widget) next.set(key, widget);
      else next.delete(key);
      return next;
    });
  }
  return <dialog aria-label={panel ? 'Add controls' : 'New control panel'} className="instrument-dialog panel-builder"
    ref={el => { if (el && !el.open) el.showModal(); }} onCancel={close}>
    <form onKeyDown={event => {
      const search = event.currentTarget.querySelector<HTMLInputElement>('input[type=search]');
      const fromSearch = search === event.target;
      if (fromSearch && event.key === 'Enter') event.preventDefault();
      if (!fromSearch && !event.altKey) return;
      if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key) || fromSearch && event.key !== 'ArrowDown') return;
      const rows = [...event.currentTarget.querySelectorAll('li')];
      const index = rows.indexOf((event.target as HTMLElement).closest('li')!);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 :
        index + (event.key === 'ArrowUp' ? -1 : 1);
      event.preventDefault();
      if (next < 0) search?.focus();
      else rows[next]?.querySelector('input')?.focus();
    }} onSubmit={event => {
      event.preventDefault();
      if (!valid || (panel && !chosen.size)) return;
      const { studioPanels, setStudioPanels } = useEditorStore.getState();
      const target = panel ? { panels: studioPanels, panelId: panel.id } : addEmptyControlPanelToPanels(studioPanels, title);
      const controls = [...chosen].map(([key, widget]) => ({
        ...widget, label: widget.label?.trim() || available.get(key)?.widget.label,
      }));
      setStudioPanels(appendPanelControls(target.panels, target.panelId, controls));
      saved(target.panelId);
    }}>
      <h3 className="text-base font-semibold">{panel ? 'Add controls to ' + (panel.title || 'Controls') : 'New control panel'}</h3>
      {!panel && <label>Panel name
        <input value={title} placeholder="Controls" onChange={event => setTitle(event.target.value)} />
      </label>}
      <input type="search" aria-label="Filter settings" placeholder="Filter blocks, settings and variables"
        value={filter} onChange={event => setFilter(event.target.value)} />
      <div className="builder-columns" aria-hidden="true">
        <span>Setting</span><span>Control</span><span>Label</span>
      </div>
      <ul>
        {matches.map(({ key, source, widget, kinds }) => {
          const row = chosen.get(key);
          return <li key={key} data-selected={!!row}>
            <label>
              <input type="checkbox" checked={!!row} onChange={() => update(key, row ? undefined : widget)} />
              <span>{source}</span>
            </label>
            {row && <>
              <select aria-label={'Type for ' + source} value={row.inputKind}
                onChange={event => update(key, { ...row, inputKind: event.target.value as StudioControlWidgetInputKind })}>
                {kinds.map(kind => <option key={kind} value={kind}>{names[kind]}</option>)}
              </select>
              <input aria-label={'Label for ' + source} value={row.label ?? ''} placeholder={widget.label}
                onChange={event => update(key, { ...row, label: event.target.value })} />
            </>}
          </li>;
        })}
        {!matches.length && <li className="empty">{choices.length ? 'No matching settings.' : 'No more writable settings or variables are available.'}</li>}
      </ul>
      {!valid && <p role="alert">A selected setting changed. Close and reopen the panel builder.</p>}
      <footer>
        <span>{chosen.size} selected</span>
        <button type="button" onClick={close}>Cancel</button>
        <button type="submit" disabled={!valid || (!!panel && !chosen.size)}>
          {panel ? 'Add controls' : chosen.size ? 'Create panel' : 'Create empty panel'}
        </button>
      </footer>
    </form>
  </dialog>;
}
