import { resolveRoles, selectRole } from '../application/runtime/block-roles';
import { compatibleChoices, selfBound } from './library-sources';
import { sinkInstanceLabel } from './model/panel-titles';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { StudioDataPanelSpec, SavedPanelBinding } from '../graph-document/model/studio-workspace';
import { resolveBinding, type BindingGraph } from '../application/runtime/named-bindings';
import { panelExtensions, type ExtensionDefinition } from './model/panel-extensions';

const select = 'rounded border border-slate-600 bg-slate-950 px-2 py-1 text-sm';

type Edit = {
  definition: ExtensionDefinition;
  nodeId: string;
  original?: StudioDataPanelSpec;
};

function fieldLabel(name: string) {
  return name.replace(/_/g, ' ').replace(/\bdb\b/gi, 'dB').replace(/\b(eq|q)\b/gi, token => token.toUpperCase()).replace(/^./, first => first.toUpperCase());
}

export function BindingForm({ edit, graph, owners, onSave, onClose }: {
  owners?: BindingGraph['nodes'];
  edit: Edit;
  graph: BindingGraph;
  onSave(bindings: Record<string, SavedPanelBinding>, owner: string): void;
  onClose(): void;
}) {
  const { definition: view, original } = edit;
  const opener = useRef(document.activeElement);
  useEffect(() => {
    const button = opener.current;
    return () => { if (button instanceof HTMLElement && button.isConnected) button.focus(); };
  }, []);
  const [chosen, choose] = useState(edit.nodeId);
  const nodeId = owners ? chosen : edit.nodeId;
  const [bindings, setBindings] = useState(original?.bindings ?? {});
  let complete = !owners || owners.some(node => node.id === nodeId);
  const automatic: ReactNode[] = [];
  const required: ReactNode[] = [];
  const optional: ReactNode[] = [];
  const roles = resolveRoles(graph, view, bindings);
  const advanced: ReactNode[] = [];
  if (roles.some(row => !row.optional && row.issue)) complete = false;
  let incompatible = false;
  for (const [name, spec] of Object.entries(view.bindings)) {
    const fixed = spec.kind === 'measurement' && spec.self ? spec.format : spec.kind === 'parameter' && spec.self;
    const target = bindings[name];
    const valid = resolveBinding(graph, spec, target, nodeId);
    if (!spec.optional && !valid) complete = false;
    const description = spec.kind === 'measurement' ? spec.format : [spec.type ?? spec.kind, spec.access].join(' · ');
    if (fixed) {
      if (!valid && !spec.optional) incompatible = true;
      if (valid || !spec.optional) automatic.push(
        <div key={name} title={description}>
          <dt>{fieldLabel(name)}</dt><dd>{valid ? nodeId + '.' + fixed : 'Unavailable'}</dd>
        </div>,
      );
      continue;
    }
    const role = roles.find(row => row.slots.includes(name));
    const options = role ? role.candidates.map(node => ({
      label: node.id + ' · ' + role.role.parameters[name],
      target: { kind: 'parameter' as const, nodeId: node.id, name: role.role.parameters[name] },
    })) : compatibleChoices(graph, spec);
    if (!role && spec.kind === 'measurement' && spec.sources && (!options.length || target && !valid)) {
      optional.push(<p key={'source-' + name} className="text-xs text-slate-400">
        {fieldLabel(name)} · {options.length ? 'Compatible sources only' : 'No compatible source'} · {spec.format}
        {spec.sources.map(source => ' · ' + source.blockType + ' (' +
          Object.keys(source.settings ?? {}).join(', ') + ')').filter((v, i, a) => a.indexOf(v) === i)}
      </p>);
    } else if (spec.optional && !options.length && !target && !role) continue;
    const index = options.findIndex(row => {
      const item = row.target;
      if (!target || item.kind !== target.kind) return false;
      if (item.kind === 'variable') return target.kind === 'variable' && item.variableId === target.variableId;
      if (target.kind === 'variable' || item.nodeId !== target.nodeId) return false;
      return item.kind !== 'parameter' || target.kind === 'parameter' && item.name === target.name;
    });
    const group = role ? advanced : spec.optional ? optional : required;
    const saved = target?.kind === 'variable' ? target.variableId : target?.kind === 'parameter'
      ? target.nodeId + '.' + target.name : target?.nodeId;
    group.push(
      <label key={name}>
        <span title={description}>{fieldLabel(name)}{spec.optional && <small>Optional</small>}</span>
        <select aria-label={name} value={target && index < 0 ? -2 : index} onChange={event => {
          const choice = options[Number(event.target.value)];
          const next = { ...bindings };
          if (choice) next[name] = choice.target;
          else delete next[name];
          setBindings(next);
        }}>
          {target && index < 0 && <option disabled value="-2">Unavailable · {saved}</option>}
          <option value="-1">{spec.optional ? 'None' : options.length ? 'Choose source' : 'No compatible source'}</option>
          {options.map(({ label }, id) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>,
    );
  }
  const single = !owners || (owners.length === 1 && owners[0].id === nodeId);
  const action = original ? 'Save connections' : owners ? 'Add instrument' : view.blockTypes ? 'Open editor' : 'Add panel';
  return <dialog ref={element => {
    if (!element || element.open) return;
    element.showModal();
    element.querySelector<HTMLElement>('select, summary')?.focus();
  }} onCancel={onClose}
    aria-label={view.title} className="instrument-dialog binding-dialog">
    <form onSubmit={event => {
      event.preventDefault();
      if (complete) onSave(bindings, nodeId);
    }}>
      <header>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7"
          strokeLinecap="round" aria-hidden="true">
          <path d="M5 3v4m0 5v9M12 3v10m0 5v3M19 3v2m0 5v11" />
          <circle cx="5" cy="9.5" r="2.5" /><circle cx="12" cy="15.5" r="2.5" /><circle cx="19" cy="7.5" r="2.5" />
        </svg>
        <h3 title={view.key}>{view.title}</h3>
      </header>
      <div className="binding-fields" onKeyDown={event => {
        if (!event.altKey || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        const fields = [...event.currentTarget.querySelectorAll<HTMLElement>('select, summary')].filter(el => el.offsetWidth);
        const index = fields.indexOf(event.target as HTMLElement);
        if (index < 0) return;
        event.preventDefault();
        event.stopPropagation();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? fields.length - 1 :
          (index + (event.key === 'ArrowUp' ? -1 : 1) + fields.length) % fields.length;
        fields[next].focus();
        fields[next].scrollIntoView({ block: 'nearest' });
      }}>
        {single ? nodeId && <div className="binding-owner"><span>Block</span><strong>{nodeId}</strong></div> :
          <label>Block
            <select aria-label="Graph block" value={nodeId} onChange={event => choose(event.target.value)}>
              {!owners.length && <option value="">No compatible block</option>}
              {owners.map(node => <option key={node.id} value={node.id}>{node.id}</option>)}
            </select>
          </label>}
        {roles.map(({ key, role, selected, candidates, assigned, issue, optional }) =>
          <div key={key} className="space-y-1">
            <label>
              <span>{role.title}{optional && <small>Optional</small>}</span>
              <select aria-label={role.title} title={selected?.type ?? role.blockTypes.join(' or ')} value={selected?.id ?? ''}
                onChange={event => setBindings(selectRole(bindings, role, event.target.value))}>
                <option value="">{assigned && !selected ? 'Check saved targets' : optional ? 'None' :
                  candidates.length ? 'Choose block' : 'No compatible block'}</option>
                {candidates.map(node => <option key={node.id} value={node.id}>{sinkInstanceLabel(node.id, node.type)} · {node.type.split('::').pop()}</option>)}
              </select>
            </label>
            {issue && (assigned || !candidates.length) && <p role="status" className="text-xs text-amber-300">{issue}</p>}
            {selected && roles.some(other => other.key !== key && other.selected === selected) &&
              <p className="text-xs text-amber-300">Shared block · These roles change the same settings.</p>}
          </div>)}
        {required}
        {optional}
        {original && Object.keys(bindings).filter(name => !Object.prototype.hasOwnProperty.call(view.bindings, name)).map(name =>
          <p key={name} role="status">Saved connection {name} is unused by this extension version and will be retained.</p>)}
        {roles.some(row => row.selected && row.slots.some(slot =>
          row.selected?.expressions?.includes(row.role.parameters[slot]))) &&
          <p role="status">Expression-backed settings are read only. Edit their inputs in Variables.</p>}
        {advanced.length > 0 && <details open={roles.some(row => row.assigned && row.issue) || undefined}>
          <summary>Inspect and edit {advanced.length} individual connections</summary>
          <p className="text-xs text-slate-400">Each role uses one block. All views of a setting share its live value.</p>
          {advanced}
        </details>}
        {automatic.length > 0 && <details open={incompatible || undefined}>
          <summary>{incompatible ? 'Check automatic bindings' :
            automatic.length + (automatic.length === 1 ? ' automatic binding' : ' automatic bindings')}</summary>
          <dl>{automatic}</dl>
        </details>}
      </div>
      <footer>
        <small className="mr-auto">Alt + ↑ ↓ · Move between connections</small>
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="submit" disabled={!complete}>{action}</button>
      </footer>
    </form>
  </dialog>;
}

export function ExtensionAuthoring({ graph, selectedId, onSave }: {
  graph: BindingGraph;
  selectedId?: string | null;
  onSave(edit: Edit, bindings: Record<string, SavedPanelBinding>): void;
}) {
  const [edit, setEdit] = useState<Edit>();
  const node = graph.nodes.find(row => row.id === selectedId);
  const views = node ? panelExtensions(node.type) : [];
  function open(definition: ExtensionDefinition) {
    const nodeId = node?.id ?? '';
    if (nodeId && selfBound(graph, definition, nodeId)) {
      onSave({ definition, nodeId }, {});
    } else setEdit({ definition, nodeId });
  }
  const caption = 'Open Custom Editor';
  if (!views.length && !edit) return null;
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    {views.length === 1 && <button className={select} title={views[0].key} onClick={() =>
      open(views[0])}>{caption} · {views[0].title}</button>}
    {views.length > 1 && <select aria-label={caption} className={select} value="" onChange={event => {
      const definition = views.find(view => view.key === event.target.value);
      if (definition) open(definition);
    }}>
      <option value="">{caption}…</option>
      {views.map(view => <option key={view.key} value={view.key}>{view.title}</option>)}
    </select>}
    {edit && <BindingForm graph={graph} edit={edit} onClose={() => setEdit(undefined)} onSave={bindings => {
      onSave(edit, bindings);
      setEdit(undefined);
    }} />}
  </div>;
}
