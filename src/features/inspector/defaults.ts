import type { RuntimeSettingsObject } from '../../lib/api/block-settings';
import type { BlockParameterMeta } from '../../lib/api/block-details';
import { isAdvancedParameter } from '../../lib/utils/parameter-groups';
import { validateStudioProperties } from '../block-properties/studio-properties';
import { editorNodeIdentity, type EditorGraphNode, type EditorNodeParameterDraft } from '../graph-editor/model/types';
import { isDescriptorBindingHiddenParameter } from '../graph-editor/runtime/studio-managed-runtime-authoring';
import { validatePatch } from '../runtime-session/model/scoped-settings';
import { runtimeSettingToGraphLiteral, runtimeWriteRestriction } from './runtime-settings-model';

export type Difference = {
  node: EditorGraphNode;
  field: BlockParameterMeta;
  before: EditorNodeParameterDraft;
  after?: EditorNodeParameterDraft;
  reason?: string;
};

export function differences(node: EditorGraphNode, fields: readonly BlockParameterMeta[],
  effective: RuntimeSettingsObject, unavailable: (name: string) => boolean): Difference[] {
  const rows: Difference[] = [];
  for (const field of fields) {
    const { name } = field;
    const before = node.parameters[name];
    // Restrict promotion to explicit, authorable settings. No inference
    // from measurements, transport settings or runtime-only keys.
    if (!before || !Object.prototype.hasOwnProperty.call(node.parameters, name) || runtimeWriteRestriction(field) ||
        isAdvancedParameter(field) || isDescriptorBindingHiddenParameter(node.blockTypeId, name) ||
        ['alias', 'transport', 'endpoint', 'stream_id', 'payload_format', 'binary_snapshot', 'incremental_rows', 'ui_constraints'].includes(name)) continue;
    const row = { node, field, before };
    if (before.bindingKind !== 'literal') {
      rows.push({ ...row, reason: 'Expression preserved' });
      continue;
    }
    const value = effective[name];
    if (unavailable(name) || !Object.prototype.hasOwnProperty.call(effective, name) || value == null) {
      rows.push({ ...row, reason: 'Unavailable or awaiting readback' });
      continue;
    }
    try {
      const patch = { [name]: value };
      validatePatch([field], patch);
      const normalized = patch[name];
      const literal = runtimeSettingToGraphLiteral(normalized);
      if (literal === undefined) throw Error('Unsupported graph literal');
      if (literal === before.value) continue;
      const type = field.declaredType ?? field.valueType;
      if ((type === 'float32' || type === 'float') && before.value.trim() &&
          Math.fround(Number(before.value)) === Math.fround(Number(literal))) continue;
      const literalValue = typeof normalized === 'object' ? literal : normalized;
      rows.push({ ...row, after: { bindingKind: 'literal', value: literal, literalValue } });
    } catch (error) {
      rows.push({ ...row, reason: error instanceof Error ? error.message : 'Unsupported value' });
    }
  }
  return rows;
}

// Check every selection before publishing one local editor update. Undo
// compares draft references so a subsequent edit is never overwritten.
export function editDefaults(nodes: EditorGraphNode[], selected: Difference[], undo = false) {
  if (!selected.length) throw Error('Select a changed value.');
  const next = [...nodes];
  for (const { node, field, before, after, reason } of selected) {
    const index = next.findIndex(n => n.instanceId === node.instanceId);
    const current = next[index];
    if (!after || reason || before.bindingKind !== 'literal' || after.bindingKind !== 'literal' ||
        !current?.[editorNodeIdentity] || current[editorNodeIdentity] !== node[editorNodeIdentity] ||
        current.blockTypeId !== node.blockTypeId || current.parameters[field.name] !== (undo ? after : before)) {
      throw Error('A selected setting changed. Review the current values.');
    }
    next[index] = { ...current, parameters: { ...current.parameters, [field.name]: undo ? before : after } };
  }
  for (const row of selected) {
    const changed = next.find(n => n.instanceId === row.node.instanceId)!;
    const errors = validateStudioProperties(changed.blockTypeId, changed.parameters, [row.field], row.field.name);
    if (Object.keys(errors).length) throw Error(Object.values(errors).join(' '));
  }
  return next;
}
