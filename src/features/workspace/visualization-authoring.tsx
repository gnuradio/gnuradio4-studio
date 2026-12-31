import { useState } from 'react';
import { viewKey, type ProducerProps, type VisualizationSource } from './library-sources';
import type { EditorGraphNode } from '../graph-editor/model/types';
import { producerKind, supportedContracts } from '../graph-editor/runtime/producer-contracts';
import type { ProducerStream } from '../graph-editor/runtime/producer-contracts';
import { compatibleView, contractChoices, selectContract, streamSuggestion } from './model/declarative-authoring';
import type { VisualizationAssociation } from './model/visualization-registry';

const inputClass = 'rounded border border-slate-600 bg-slate-950 px-2 py-1 text-sm';
export type AddVisualization = (node: EditorGraphNode, view: VisualizationAssociation, stream: ProducerStream, transport: string) => void;

export function VisualizationAuthoring({ producers, details, transportFor, onAdd, onAddContract, selection, graphEditable, onCancel }: ProducerProps & {
  graphEditable: boolean;
  producers: VisualizationSource[];
  selection?: string;
  onAdd?: AddVisualization;
  onCancel?(): void;
}) {
  const [reviewId, setReviewId] = useState<string>();
  const [nodeId, selectNode] = useState('');
  const [transportChoice, selectTransport] = useState('');
  const [selectedContracts, selectContracts] = useState<Record<string, string>>({});
  const selected = producers.find(row => row.node.instanceId === nodeId) ?? producers[0];
  if (!selected) return <p>No compatible producer in this graph.</p>;

  const { node, views } = selected;
  const review = reviewId === node.instanceId;
  const choices = contractChoices(views, node.stream);
  const stream = node.stream ?? streamSuggestion(choices, selectedContracts);
  const view = views.find(item => viewKey(item) === selection);
  const transports = choices.map(([mode]) => mode).filter(mode =>
    !view || view.contracts.some(contract => contract.transport === mode));
  const authoredTransport = transportFor(node);
  const contractTransport = [transportChoice, authoredTransport, transports[0]]
    .find(choice => transports.some(mode => mode === choice)) ?? '';
  const transport = node.stream ? authoredTransport : contractTransport;
  const contractsToShow = node.stream ? choices.filter(([mode]) => mode === contractTransport) : choices;
  const candidatesToAdd = node.stream ? contractsToShow[0]?.[1] : undefined;
  const pendingContract = selectContract(candidatesToAdd, selectedContracts[contractTransport]);
  const compatible = view && compatibleView(view, stream, transport);
  const caption = stream?.contracts.map(c => c.transport + ' / ' + c.payloadFormat + ' / ' + c.wire).join(', ');

  const changesGraph = !view || !node.stream;
  const blocked = changesGraph && !graphEditable;
  const replacesTransport = node.parameters.transport?.value !== transport;
  return (
    <div className="flex flex-col gap-3">
      <label>Signal or measurement<select className={inputClass} aria-label="Signal or measurement" disabled={review} value={node.instanceId} onChange={event => {
        selectNode(event.target.value);
        selectTransport('');
        selectContracts({});
      }}>
        {producers.map(({ node }) => <option key={node.instanceId} value={node.instanceId}>{node.instanceId}{node.displayName && node.displayName !== node.instanceId ? ' · ' + node.displayName : ''}</option>)}
      </select></label>
      {blocked && <p role="status">Stop the session before changing graph streams.</p>}
      {view && !review && <p>{node.stream ? 'Uses the existing stream. The graph stays unchanged.' :
        'This source needs a new stream declaration in the graph.'}</p>}
      {!review && <details open={!view || undefined}>
        <summary>Advanced settings</summary>
        <fieldset className="grid gap-2 pt-2" disabled={blocked}>
          {!view && transport === 'websocket' && producerKind(node.blockTypeId) === 'waterfall' && node.stream &&
            details.get(node.blockTypeId)?.parameters.some(p => p.name === 'binary_snapshot') &&
            <label>Waterfall snapshots <select className={inputClass}
              value={node.stream.contracts.find(c => c.transport === transport)?.payloadFormat}
              onChange={event => onAddContract(node, supportedContracts('waterfall').find(c =>
                c.transport === transport && c.payloadFormat === event.target.value)!)}>
              <option value="waterfall-spectrum-json-v1">JSON</option><option value="waterfall-spectrum-binary-v1">Binary v1</option>
              {details.get(node.blockTypeId)?.parameters.some(p => p.name === 'incremental_rows') &&
                <option value="waterfall-rows-binary-v1">Incremental rows v1</option>}
            </select></label>}
          {(!node.stream || !view) && transports.length > 0 && (
            <label className="flex flex-wrap items-center gap-2 text-slate-300">
              {node.stream ? 'Transport contract to add' : 'Producer transport'}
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
          {!view && node.stream && contractTransport && (
            <>
              {candidatesToAdd?.size === 1 && pendingContract && <span className="text-slate-300">{pendingContract.payloadFormat} / {pendingContract.wire}</span>}
              <button type="button" className={inputClass} disabled={!pendingContract} onClick={() => {
                if (pendingContract) onAddContract(node, pendingContract);
              }}>Add transport contract</button>
            </>
          )}
          {!view && !transports.length && <p>All available transports have a saved contract.</p>}
          {view && caption && <p className="break-words">{caption}</p>}
        </fieldset>
      </details>}
      {view && <>
        {review && !node.stream && <div role="alert" className="stream-review">
          <strong>Change the executable graph?</strong>
          <p>Declare a measurement stream on <b>{node.instanceId}</b>.
            {replacesTransport && ' Set its transport to ' + transport + (node.parameters.transport?.bindingKind === 'expression'
              ? ', replacing the current expression.' : '.')} No blocks or edges will be added.</p>
          <p>Removing the instrument later will keep the stream.</p>
        </div>}
        <div className="view-actions">
          {review && <button type="button" onClick={() => setReviewId(undefined)}>Back</button>}
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="button" className="instrument-primary" disabled={blocked || !compatible || !stream} onClick={() => {
            if (!node.stream && !review) return setReviewId(node.instanceId);
            if (compatible && stream && !blocked) onAdd?.(node, view, stream, transport);
          }}>{node.stream ? 'Add visualization' : review ? 'Declare stream and add visualization' : 'Review graph change…'}</button>
        </div>
        {!compatible && <p>Choose a compatible transport and contract in Advanced settings.</p>}
      </>}
    </div>
  );
}
