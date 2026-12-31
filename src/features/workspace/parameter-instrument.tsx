import { useState } from 'react';
import { buildControlWidgetDraft, getCompatibleControlWidgetInputKinds } from '../control-panels/control-panel-authoring';
import { resolveBinding, type BindingGraph } from '../application/runtime/named-bindings';
import { allocateWorkspaceId, type StudioControlPanelSpec } from '../graph-document/model/studio-workspace';
import { useEditorStore } from '../graph-editor/store/editorStore';

// Only offer explicitly authored numeric settings with a reflected writable target.
export function ParameterInstrument({ graph, selectedId, added }: {
  graph: BindingGraph;
  selectedId?: string;
  added?(): void;
}) {
  const nodes = useEditorStore(state => state.nodes);
  const [key, setKey] = useState('');
  const fields = graph.nodes.flatMap(node => {
    if (selectedId && node.id !== selectedId) return [];
    const authored = nodes.find(row => row.instanceId === node.id)?.parameters;
    return node.parameters.flatMap(parameter => {
      if (!authored?.[parameter.name] || !getCompatibleControlWidgetInputKinds(parameter).includes('number') ||
          !resolveBinding(graph, { kind: 'parameter', access: 'write' },
            { kind: 'parameter', nodeId: node.id, name: parameter.name })) return [];
      return [{ nodeId: node.id, parameter, key: JSON.stringify([node.id, parameter.name]) }];
    });
  });
  if (!fields.length) return null;
  const field = fields.find(row => row.key === key) ?? fields[0];
  function add(inputKind: 'number' | 'slider') {
    const { studioPanels, setStudioPanels } = useEditorStore.getState();
    const widget = buildControlWidgetDraft(field);
    const instruments = studioPanels.flatMap(p => p.kind === 'control' ? p.widgets : []);
    const panel: StudioControlPanelSpec = {
      id: allocateWorkspaceId('panel', studioPanels), kind: 'control', visible: true,
      title: field.nodeId + ' · ' + field.parameter.name,
      widgets: [{ ...widget, inputKind, id: allocateWorkspaceId('widget', instruments) }],
    };
    setStudioPanels([...studioPanels, panel]);
    added?.();
  }
  return <div className="flex flex-wrap items-center gap-1 text-xs">
    <select className="max-w-48 rounded bg-panel p-1" aria-label="Control setting" value={field.key}
      onChange={event => setKey(event.target.value)}>
      {fields.map(row => <option key={row.key} value={row.key}>{row.nodeId} · {row.parameter.name}</option>)}
    </select>
    <button className="rounded border px-2 py-1" onClick={() => add('number')}>+ Number</button>
    <button className="rounded border px-2 py-1" onClick={() => add('slider')}>+ Slider</button>
  </div>;
}
