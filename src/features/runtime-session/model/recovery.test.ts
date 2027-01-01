import { expect, it } from 'vitest';
import type { GraphDocument } from '../../graph-document/model/types';
import { editorNodeIdentity, type EditorGraphNode } from '../../graph-editor/model/types';
import { bindingSignature, matchesRun, recoverRun, sameNodes } from './recovery';
import { executionKey, sessionKey } from './stream-identity';

const session = { id: 'session', serverInstanceId: 'server', executionId: 'execution', createdAt: 'now',
  updatedAt: 'now', name: 'run', state: 'running' as const, lastError: null };
const receipt = { nonce: 'nonce', session: sessionKey(session), execution: executionKey(session), id: session.id,
  submission: 'graph', bindings: 'bindings', time: 'now', ids: ['one'] as [string] };

it('rejects server restart, recycled IDs, stopped runs and incomplete identities', () => {
  expect(matchesRun(receipt, session)).toBe(true);
  for (const change of [{ serverInstanceId: 'other' }, { createdAt: 'later' }, { executionId: 'new' },
    { id: 'other' }, { state: 'stopped' as const }, { executionId: undefined }, { serverInstanceId: undefined }]) {
    expect(matchesRun(receipt, { ...session, ...change })).toBe(false);
  }
});

it('requires the same checkpoint nonce and fresh node symbols on every recovery', () => {
  const node = { instanceId: 'one', [editorNodeIdentity]: Symbol() } as EditorGraphNode;
  const storage = (value: unknown) => ({ sessionStorage: { getItem: () => JSON.stringify(value) } }) as unknown as Window;
  const recovery = recoverRun(storage(receipt), 'nonce', [node])!;
  expect(sameNodes(recovery, [node])).toBe(true);
  expect(sameNodes(recovery, [{ ...node, [editorNodeIdentity]: Symbol() }])).toBe(false);
  expect(recoverRun(storage(receipt), 'other', [node])).toBeUndefined();
  expect(recoverRun(storage(receipt), 'nonce', [])).toBeUndefined();
  expect(recoverRun(storage({}), 'nonce', [node])).toBeUndefined();
  expect(recoverRun(storage(null), 'nonce', [node])).toBeUndefined();
});

it('checks control targets and variable relationships independently of equal executable content', () => {
  const signature = (name: string, expr: string, visible = true) => bindingSignature({
    graph: { nodes: [], edges: [] }, format: 'gr4-studio.graph', version: 2,
    metadata: { name: 'test', studio: {
      panels: [{ kind: 'visualization', visualizationId: 'test', nodeId: 'n', id: 'p', visible, previewOnCanvas: false,
        bindings: { knob: { kind: 'parameter', nodeId: 'n', name } } }],
      variables: [{ id: 'v', name: 'value', binding: { kind: 'expression', expr } }],
    } },
  } as GraphDocument, new Map());
  expect(signature('gain', '1+1')).toBe(signature('gain', '1+1', false));
  expect(signature('gain', '1+1')).not.toBe(signature('trim', '1+1'));
  expect(signature('gain', '1+1')).not.toBe(signature('gain', '2'));
});
