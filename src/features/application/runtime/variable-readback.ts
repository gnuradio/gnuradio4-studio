import type { BindingVariable } from './named-bindings';

type Address = { tabId: string; execution: string };
type Report = Address & { type: 'variables'; variables: readonly BindingVariable[] };

// The owner resolves expressions and propagation. Detached views can observe
// the resolved graph values without copying the graph or evaluating it again.
export function variableReadback(address: Address, receive?: (rows: readonly BindingVariable[]) => void) {
  if (typeof BroadcastChannel === 'undefined') return;
  const bus = new BroadcastChannel('gr4-studio:display:resolved-variables');
  let latest: Report | undefined;
  bus.onmessage = ({ data }) => {
    if (data?.tabId !== address.tabId || data?.execution !== address.execution) return;
    if (data.type === 'refresh' && latest) bus.postMessage(latest);
    if (data.type === 'variables' && receive && Array.isArray(data.variables)) receive(data.variables);
  };
  if (receive) bus.postMessage({ ...address, type: 'refresh' });
  return {
    send(variables: readonly BindingVariable[]) {
      latest = { ...address, type: 'variables', variables };
      bus.postMessage(latest);
    },
    close: () => bus.close(),
  };
}
