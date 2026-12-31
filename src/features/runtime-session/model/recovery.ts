import { z } from 'zod';
import type { BlockDetails } from '../../../lib/api/block-details';
import type { SessionRecord } from '../../../lib/api/sessionsApi';
import type { GraphDocument } from '../../graph-document/model/types';
import { editorNodeIdentity, type EditorGraphNode } from '../../graph-editor/model/types';
import { executionKey, sessionKey } from './stream-identity';

const prefix = 'gr4-studio:submission:';
const text = z.string().min(1);
const schema = z.object({
  nonce: text, id: text, session: text, execution: text, submission: text,
  bindings: text, ids: z.array(text).nonempty(), time: text,
});
export type Receipt = z.infer<typeof schema>;
export type Recovery = { receipt: Receipt; identities: ReadonlyMap<string, symbol> };

// A receipt is a local record of an acknowledged submission, never a credential.
// Compare the complete executable and binding inputs, including expressions
// which can resolve to identical YAML. Ignore frame geometry and plot styles.
export function bindingSignature(document: GraphDocument, catalog: ReadonlyMap<string, BlockDetails>) {
  const { schedulerId, studio } = document.metadata;
  const nodes = document.graph.nodes.map(({ id, blockType, parameters, stream, executionMode }) =>
    [id, blockType, parameters, stream, executionMode, catalog.get(blockType)?.parameters]);
  const panels = studio?.panels.map(p => [p.id, p.nodeId, p.kind,
    p.kind === 'control' ? p.widgets.map(w => [w.id, w.binding]) : [p.visualizationId, p.bindingId, p.bindings]]);
  return JSON.stringify([schedulerId, nodes, studio?.variables, panels]);
}

export function rememberRun(session: SessionRecord, submission: string, bindings: string,
  identities: ReadonlyMap<string, symbol> | null, time: string): Recovery | undefined {
  if (session.state !== 'running' || !session.serverInstanceId || !session.createdAt ||
      !session.executionId || !identities?.size || typeof window === 'undefined') return;
  try {
    const receipt = schema.parse({ nonce: crypto.randomUUID(), id: session.id, session: sessionKey(session),
      execution: executionKey(session), submission, bindings, ids: [...identities.keys()], time });
    window.sessionStorage.setItem(prefix + receipt.nonce, JSON.stringify(receipt));
    return { receipt, identities };
  } catch { return; } // Quota or policy denial leaves this run usable until refresh.
}

export function forgetRun(receipt: Receipt) {
  try { window.sessionStorage.removeItem(prefix + receipt.nonce); } catch { /* storage unavailable */ }
}

export function recoverRun(win: Window, nonce: string, nodes: readonly EditorGraphNode[]): Recovery | undefined {
  try {
    const receipt = schema.parse(JSON.parse(win.sessionStorage.getItem(prefix + nonce) ?? 'null'));
    if (receipt.nonce !== nonce || new Set(receipt.ids).size !== receipt.ids.length) return;
    const identities = new Map<string, symbol>();
    for (const node of nodes) {
      const identity = node[editorNodeIdentity];
      if (identity && receipt.ids.includes(node.instanceId)) identities.set(node.instanceId, identity);
    }
    if (identities.size === receipt.ids.length) return { receipt, identities };
  } catch { return; }
}

export function sameNodes(recovery: Recovery, nodes: readonly EditorGraphNode[]) {
  const current = new Map(nodes.map(node => [node.instanceId, node[editorNodeIdentity]]));
  return recovery.receipt.ids.every(id => current.get(id) && current.get(id) === recovery.identities.get(id));
}

export function matchesRun(receipt: Receipt, session: SessionRecord) {
  return Boolean(session.serverInstanceId && session.executionId && session.createdAt && session.state === 'running' &&
    session.id === receipt.id && sessionKey(session) === receipt.session && executionKey(session) === receipt.execution);
}
