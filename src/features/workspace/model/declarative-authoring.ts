import type { BlockDetails } from '../../../lib/api/block-details';
import type { EditorGraphNode } from '../../graph-editor/model/types';
import { mappingProblem } from './declarative-contracts';
import { visualizationsFor, type VisualizationAssociation } from './visualization-registry';
import { producerKind, supportedContracts } from '../../graph-editor/runtime/producer-contracts';
import type { ProducerStream, StreamContract } from '../../graph-editor/runtime/producer-contracts';

type ContractChoice = { contract: StreamContract; packages: Set<string> };

export function eligibleVisualizations(block: BlockDetails) {
  return visualizationsFor(block.blockTypeId).filter(view =>
    !view.bindingId || !mappingProblem(block, block.blockTypeId, view.parameters ?? {}));
}

export function contractChoices(views: readonly VisualizationAssociation[], saved?: ProducerStream) {
  const savedTransports = new Set(saved?.contracts.map(row => row.transport));
  const transports = new Map<StreamContract['transport'], Map<string, ContractChoice>>();
  for (const view of views) {
    const provider = view.bindingId?.split('/')[0] ?? 'Studio';
    for (const { transport, payloadFormat, wire } of view.contracts) {
      if (savedTransports.has(transport)) continue;
      const choices = transports.get(transport) ?? new Map<string, ContractChoice>();
      transports.set(transport, choices);
      const key = payloadFormat + ' / ' + wire;
      const candidate = choices.get(key) ?? { contract: { transport, payloadFormat, wire }, packages: new Set<string>() };
      candidate.packages.add(provider);
      choices.set(key, candidate);
    }
  }
  return [...transports].sort(([a], [b]) => a.localeCompare(b));
}

export function selectContract(candidates: ReadonlyMap<string, ContractChoice> | undefined, selection: string | undefined) {
  return (candidates?.size === 1 ? candidates.values().next().value : candidates?.get(selection ?? ''))?.contract;
}

export function streamSuggestion(choices: ReturnType<typeof contractChoices>, selected: Readonly<Record<string, string>>) {
  const contracts = choices.flatMap(([transport, candidates]) => {
    const contract = selectContract(candidates, selected[transport]);
    return contract ? [contract] : [];
  });
  return contracts.length ? { contracts } : undefined;
}

export function appendTransportContract(node: EditorGraphNode, contract: StreamContract): EditorGraphNode {
  if (producerKind(node.blockTypeId) === 'waterfall' && node.stream && contract.transport === 'websocket' &&
      supportedContracts('waterfall').some(c => c.wire === contract.wire && c.payloadFormat === contract.payloadFormat && c.transport === contract.transport) &&
      node.stream.contracts.some(c => c.transport === contract.transport)) {
    return { ...node, stream: { contracts: node.stream.contracts.map(c => c.transport === contract.transport ? contract : c) } };
  }
  if (!node.stream || node.stream.contracts.some(row => row.transport === contract.transport)) return node;
  return { ...node, stream: { contracts: [...node.stream.contracts, contract] } };
}

export function compatibleView(view: VisualizationAssociation, stream: ProducerStream | undefined, transport: string) {
  const contract = stream?.contracts.find(row => row.transport === transport);
  return Boolean(contract && view.contracts.some(row => row.transport === transport &&
    row.wire === contract.wire && row.payloadFormat === contract.payloadFormat));
}
