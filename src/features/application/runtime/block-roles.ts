import type { BlockRole } from '../../../../sdk/extension';
import type { SavedPanelBinding } from '../../graph-document/model/studio-workspace';
import type { ExtensionDefinition } from '../../workspace/model/panel-extensions';
import { resolveParameter, type BindingGraph } from './named-bindings';

type Targets = Record<string, SavedPanelBinding>;

export function selectRole(previous: Targets, role: BlockRole, nodeId: string): Targets {
  const next = { ...previous };
  for (const [slot, name] of Object.entries(role.parameters)) {
    if (nodeId) next[slot] = { kind: 'parameter', nodeId, name };
    else delete next[slot];
  }
  return next;
}

// Selection is a projection of the explicit targets, never a second saved identity.
export function resolveRoles(graph: BindingGraph, view: ExtensionDefinition, saved: Targets) {
  return Object.entries(view.roles ?? {}).map(([key, role]) => {
    const slots = Object.keys(role.parameters);
    const optional = !!view.bindings[slots[0]].optional;
    const candidates = graph.nodes.filter(node => role.blockTypes.includes(node.type) &&
      slots.every(slot => {
        const spec = view.bindings[slot];
        return spec.kind === 'parameter' && resolveParameter(node, spec, role.parameters[slot], !!graph.draft);
      }));
    const selected = candidates.find(node => slots.every(slot => {
      const target = saved[slot];
      return target?.kind === 'parameter' && target.nodeId === node.id && target.name === role.parameters[slot];
    }));
    const assigned = slots.some(slot => saved[slot]);
    const ids = new Set(slots.flatMap(slot => {
      const target = saved[slot];
      return target && target.kind !== 'variable' ? [target.nodeId] : [];
    }));
    const issue = selected || optional && !assigned ? undefined
      : assigned ? 'Check connections for ' + ([...ids].join(', ') || role.title) + '. Expected one compatible ' +
        role.blockTypes.join(' or ') + ' with ' + Object.values(role.parameters).join(', ') + '.'
      : candidates.length ? 'Choose one block.' : 'Requires ' + role.blockTypes.join(' or ') +
        ' with compatible settings (' + Object.values(role.parameters).join(', ') + ').';
    return { key, role, slots, optional, candidates, selected, assigned, issue };
  });
}
