import { useState } from 'react';
import { getCompatibleControlWidgetInputKinds } from '../control-panels/control-panel-authoring';
import type { BindingGraph } from '../application/runtime/named-bindings';
import { useEditorStore } from '../graph-editor/store/editorStore';
import { addControl, controlFields } from './library-sources';

export function ParameterInstrument({ graph, selectedId, added }: {
  graph: BindingGraph;
  selectedId?: string;
  added?(): void;
}) {
  const nodes = useEditorStore(state => state.nodes);
  const [key, setKey] = useState('');
  const fields = controlFields(graph, nodes, 'number', selectedId);
  if (!fields.length) return null;
  const field = fields.find(row => row.key === key) ?? fields[0];
  function add(inputKind: 'number' | 'slider') {
    addControl(field, inputKind);
    added?.();
  }
  return <div className="flex flex-wrap items-center gap-1 text-xs">
    <select className="max-w-48 rounded bg-panel p-1" aria-label="Control setting" value={field.key}
      onChange={event => setKey(event.target.value)}>
      {fields.map(row => <option key={row.key} value={row.key}>{row.nodeId} · {row.parameter.name}</option>)}
    </select>
    <button className="rounded border px-2 py-1" onClick={() => add('number')}>+ Number</button>
    {getCompatibleControlWidgetInputKinds(field.parameter).includes('slider') &&
      <button className="rounded border px-2 py-1" onClick={() => add('slider')}>+ Slider</button>}
  </div>;
}
