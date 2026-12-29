import { describe, expect, it } from 'vitest';
import { isLinearBypassableBlock } from './node-execution';
import { resolveRenderedPorts } from '../../ports/model/resolveRenderedPorts';
import type { SchemaPort } from '../../ports/model/types';

function resolve(input: Partial<SchemaPort>, output: Partial<SchemaPort>) {
  return resolveRenderedPorts({
    schemaPorts: [
      { name: 'in', direction: 'input', cardinalityKind: 'fixed', ...input },
      { name: 'out', direction: 'output', cardinalityKind: 'fixed', ...output },
    ],
    parameterValues: { width: '1' },
  });
}

describe('node execution helpers', () => {
  it('permits one resolved endpoint on each side, including singleton collections', () => {
    expect(isLinearBypassableBlock(resolve({}, {}))).toBe(true);
    expect(isLinearBypassableBlock(resolve(
      { collectionKind: 'fixed', fixedExtent: 1 },
      { cardinalityKind: 'dynamic', countSource: 'setting', sizeParameter: 'width' },
    ))).toBe(true);
  });

  it('rejects missing, unresolved, empty, and multi-lane ports in both directions', () => {
    expect(isLinearBypassableBlock(undefined)).toBe(false);
    const invalid: Partial<SchemaPort>[] = [
      { collectionKind: 'unknown' },
      { collectionKind: 'fixed', fixedExtent: 0 },
      { collectionKind: 'fixed', fixedExtent: 2 },
      { cardinalityKind: 'dynamic', countSource: 'unknown' },
      { cardinalityKind: 'dynamic', countSource: 'snapshot', currentPortCount: 32 },
    ];
    for (const port of invalid) {
      expect(isLinearBypassableBlock(resolve(port, {}))).toBe(false);
      expect(isLinearBypassableBlock(resolve({}, port))).toBe(false);
    }
  });
});
