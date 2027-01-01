import type { BlockDetails } from '../../lib/api/block-details';
import type { RuntimeSettingsObject } from '../../lib/api/block-settings';
import type { EditorGraphNode } from '../graph-editor/model/types';
import { differences, editDefaults } from '../inspector/defaults';
import { blockChannel } from '../runtime-session/model/control-service';

// Keep the execution's existing channels alive across board changes. No extra
// polling, writes or subscriptions to the backend are needed.
export function retainControlChannels(execution: string, nodes: EditorGraphNode[]) {
  const release = nodes.map(node => blockChannel(execution, node.instanceId).observe(() => {}));
  return () => release.forEach(stop => stop());
}

export function nodesForRestart(execution: string, nodes: EditorGraphNode[], catalog: ReadonlyMap<string, BlockDetails>) {
  const changes = nodes.flatMap(node => {
    const channel = blockChannel(execution, node.instanceId);
    if (!channel.revision) return [];
    const fields = catalog.get(node.blockTypeId)?.parameters ?? [];
    const confirmed: RuntimeSettingsObject = {};
    for (const { name } of fields) {
      const state = channel.snapshot(name);
      if (state.pending || state.stale || state.unconfirmed || state.error || state.accepted === undefined ||
          state.effective === undefined || JSON.stringify(state.accepted) !== JSON.stringify(state.effective)) continue;
      confirmed[name] = state.effective;
    }
    // Share the editor's authorability, expression and validation checks.
    return differences(node, fields, confirmed, () => false).filter(row => row.after);
  });
  return changes.length ? editDefaults(nodes, changes) : nodes;
}
