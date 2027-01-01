import { describe, expect, it } from 'vitest';
import type { BlockParameterMeta } from '../../lib/api/block-details';
import { editorNodeIdentity, type EditorGraphNode } from '../graph-editor/model/types';
import { differences, editDefaults } from './defaults';

const fields: BlockParameterMeta[] = ['frequency', 'level', 'derived', 'locked', 'implicit'].map(name => ({
  name, label: name, mutable: true, readOnly: name === 'locked', valueKind: 'scalar',
  declaredType: 'float32', minimum: 0, maximum: 2000, unit: 'Hz',
}));
const node: EditorGraphNode = {
  instanceId: 'a', blockTypeId: 'example', displayName: 'Example', position: { x: 0, y: 0 },
  [editorNodeIdentity]: Symbol(), parameters: {
    frequency: { bindingKind: 'literal', value: '880' },
    level: { bindingKind: 'literal', value: '2' },
    locked: { bindingKind: 'literal', value: '0' },
    derived: { bindingKind: 'expression', value: 'scale * 2' },
  },
};

describe('reviewing defaults', () => {
  it('preserves authored relationships, excludes telemetry and undoes only untouched choices', () => {
    const rows = differences(node, fields, { frequency: 990, level: 5, locked: 6, derived: 7, implicit: 1 }, () => false);
    expect(rows.map(row => row.field.name)).toEqual(['frequency', 'level', 'derived']);
    expect(rows[2].after).toBeUndefined();
    expect(() => editDefaults([node], rows)).toThrow();
    const next = editDefaults([node], [rows[0]]);
    expect(next[0].parameters.frequency.literalValue).toBe(990);
    expect(next[0].parameters.level).toBe(node.parameters.level);
    expect(next[0].parameters.derived).toBe(node.parameters.derived);
    expect(editDefaults(next, [rows[0]], true)).toEqual([node]);
    expect(() => editDefaults([node], [rows[0]], true)).toThrow();
    expect(() => editDefaults([{ ...node, [editorNodeIdentity]: Symbol() }], [rows[0]])).toThrow();
  });
  it('rejects stale, absent, out of range and unsupported values', () => {
    for (const value of [null, 3000, Infinity, true, 'NaN']) {
      const rows = differences(node, fields, { frequency: value }, () => false);
      expect(rows.every(row => !row.after)).toBe(true);
    }
    expect(differences(node, fields, { frequency: 990 }, () => true)[0].after).toBeUndefined();
  });
});
