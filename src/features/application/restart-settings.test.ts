import { expect, it } from 'vitest';
import { editorNodeIdentity, type EditorGraphNode } from '../graph-editor/model/types';
import { blockChannel } from '../runtime-session/model/control-service';
import { nodesForRestart, retainControlChannels } from './restart-settings';

it('carries confirmed literal edits only across an application restart', async () => {
  const node: EditorGraphNode = {
    instanceId: 'tone', blockTypeId: 'source', displayName: 'Source', position: { x: 0, y: 0 },
    [editorNodeIdentity]: Symbol(),
    parameters: {
      frequency: { bindingKind: 'literal', value: '100' },
      level: { bindingKind: 'literal', value: '1' },
      modulation: { bindingKind: 'expression', value: 'rate * 2' },
    },
  };
  const parameters = Object.keys(node.parameters).map(name => ({
    name, label: name, mutable: true, readOnly: false, valueKind: 'scalar' as const, declaredType: 'float32',
  }));
  const catalog = new Map([['source', { blockTypeId: 'source', displayName: 'Source', parameters, inputPorts: [], outputPorts: [] }]]);
  const nodes = [node];
  const release = retainControlChannels('first', nodes);
  const channel = blockChannel('first', 'tone');
  const values = { frequency: 125, modulation: 99 };
  await channel.write(values, async () => ({ sessionId: 's', block: 'tone', appliedVia: 'staged_settings', accepted: true }));
  expect(nodesForRestart('first', nodes, catalog)).toBe(nodes);
  await channel.read(async () => ({ ...values, level: 2 }));
  const next = nodesForRestart('first', nodes, catalog);
  expect(next[0].parameters.frequency.value).toBe('125');
  expect(next[0].parameters.modulation).toBe(node.parameters.modulation);
  expect(next[0].parameters.level).toBe(node.parameters.level);
  expect(node.parameters.frequency.value).toBe('100');
  expect(nodesForRestart('other', nodes, catalog)).toBe(nodes);
  release();
  expect(nodesForRestart('first', nodes, catalog)).toBe(nodes);
});
