import { useState } from 'react';
import type { BlockDetails } from '../../lib/api/block-details';
import type { EditorGraphNode } from '../graph-editor/model/types';
import { producerKind, supportedContracts } from '../graph-editor/runtime/producer-contracts';
import type { ProducerStream, StreamContract } from '../graph-editor/runtime/producer-contracts';
import { compatibleView, contractChoices, eligibleVisualizations, selectContract, streamSuggestion } from './model/declarative-authoring';
import type { VisualizationAssociation } from './model/visualization-registry';

const inputClass = 'rounded border border-slate-600 bg-slate-950 px-2 py-1 text-sm';
const viewKey = (view: VisualizationAssociation) => view.bindingId ?? view.visualizationId;

export function VisualizationAuthoring({ nodes, details, transportFor, onAdd, onAddContract }: {
  nodes: readonly EditorGraphNode[];
  details: ReadonlyMap<string, BlockDetails>;
  transportFor: (node: EditorGraphNode) => string;
  onAdd: (node: EditorGraphNode, view: VisualizationAssociation, stream: ProducerStream, transport: string) => void;
  onAddContract: (node: EditorGraphNode, contract: StreamContract) => void;
}) {
  const [nodeId, selectNode] = useState('');
  const [selection, selectView] = useState('');
  const [transportChoice, selectTransport] = useState('');
  const [selectedContracts, selectContracts] = useState<Record<string, string>>({});
  const producers = nodes.flatMap(node => {
    const meta = details.get(node.blockTypeId);
    const views = meta ? eligibleVisualizations(meta) : [];
    return views.length ? [{ node, views }] : [];
  });
  const selected = producers.find(row => row.node.instanceId === nodeId) ?? producers[0];
  if (!selected) return null;

  const { node, views } = selected;
  const choices = contractChoices(views, node.stream);
  const stream = node.stream ?? streamSuggestion(choices, selectedContracts);
  const transports = choices.map(([mode]) => mode);
  const authoredTransport = transportFor(node);
  const contractTransport = [transportChoice, authoredTransport, transports[0]]
    .find(choice => transports.some(mode => mode === choice)) ?? '';
  const transport = node.stream ? authoredTransport : contractTransport;
  const contractsToShow = node.stream ? choices.filter(([mode]) => mode === contractTransport) : choices;
  const candidatesToAdd = node.stream ? contractsToShow[0]?.[1] : undefined;
  const pendingContract = selectContract(candidatesToAdd, selectedContracts[contractTransport]);
  const compatible = views.filter(view => compatibleView(view, stream, transport));
  const view = compatible.find(item => viewKey(item) === selection) ?? compatible[0];
  const caption = stream?.contracts.map(c => c.transport + ' / ' + c.payloadFormat + ' / ' + c.wire).join(', ');

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-700 p-2 text-sm">
      <select className={inputClass} aria-label="Visualization block" value={node.instanceId} onChange={event => {
        selectNode(event.target.value);
        selectView('');
        selectTransport('');
        selectContracts({});
      }}>
        {producers.map(({ node }) => <option key={node.instanceId} value={node.instanceId}>{node.instanceId}</option>)}
      </select>
      {transport === 'websocket' && producerKind(node.blockTypeId) === 'waterfall' && node.stream &&
        details.get(node.blockTypeId)?.parameters.some(p => p.name === 'binary_snapshot') &&
        <label>Waterfall snapshots <select className={inputClass}
          value={node.stream.contracts.find(c => c.transport === transport)?.wire}
          onChange={event => onAddContract(node, supportedContracts('waterfall').find(c =>
            c.transport === transport && c.wire === event.target.value)!)}>
          <option value="json">JSON</option><option value="binary">Binary v1</option>
        </select></label>}
      {transports.length > 0 && (
        <label className="flex flex-wrap items-center gap-2 text-slate-300">
          {node.stream && 'Transport contract to add'}
          <select className={inputClass} aria-label={node.stream ? 'Transport contract to add' : 'Producer transport'}
            value={contractTransport} onChange={event => selectTransport(event.target.value)}>
            {transports.map(mode => <option key={mode}>{mode}</option>)}
          </select>
        </label>
      )}
      {contractsToShow.filter(([, candidates]) => candidates.size > 1).map(([mode, candidates]) => (
        <label key={mode} className="flex flex-wrap items-center gap-2 text-slate-300">
          {mode} contract conflict among {[...new Set([...candidates.values()].flatMap(candidate => [...candidate.packages]))].join(', ')}
          <select className={inputClass} aria-label={`Contract for ${mode}`} value={selectedContracts[mode] ?? ''}
            onChange={({ target: { value } }) => selectContracts(current => ({ ...current, [mode]: value }))}>
            <option value="">Choose a contract</option>
            {[...candidates].map(([key, { packages }]) => (
              <option key={key} value={key}>{key} ({[...packages].join(', ')})</option>
            ))}
          </select>
        </label>
      ))}
      {node.stream && contractTransport && (
        <>
          {candidatesToAdd?.size === 1 && pendingContract && <span className="text-slate-300">{pendingContract.payloadFormat} / {pendingContract.wire}</span>}
          <button type="button" className={inputClass} disabled={!pendingContract} onClick={() => {
            if (pendingContract) onAddContract(node, pendingContract);
          }}>Add transport contract</button>
        </>
      )}
      <select className={inputClass} aria-label="Visualization" value={view ? viewKey(view) : ''} onChange={event => selectView(event.target.value)}>
        {!view && <option value="">No compatible visualization</option>}
        {compatible.map(item => (
          <option key={viewKey(item)} value={viewKey(item)}>
            {item.title ?? (item.visualizationId === 'builtin.phosphor' ? 'Persistence spectrum' : item.visualizationId)}
            {item.bindingId ? ' (' + item.bindingId + ')' : ''}
          </option>
        ))}
      </select>
      <button type="button" className={inputClass} disabled={!view || !stream} onClick={() => {
        if (view && stream) onAdd(node, view, stream, transport);
      }}>{node.stream ? 'Add visualization' : 'Accept stream and add visualization'}</button>
      {!node.stream && caption && <span className="text-slate-300">{caption}</span>}
      {!view && node.stream && <span className="text-slate-300">Check the block transport and saved stream contract.</span>}
    </div>
  );
}
