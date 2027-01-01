import { expect, it } from 'vitest';
import { reduceRows } from './waterfall-rows';

it('rejects orphan deltas, short frames, nonfinite samples, impossible axes and oversized histories', () => {
  const b = new ArrayBuffer(88);
  const v = new DataView(b);
  [0x35574647, 1, 4, 2, 1, 4].forEach((n, i) => v.setUint32(4 * i, n, true));
  v.setFloat64(24, 8, true);
  v.setUint32(56, 1, true);
  v.setUint32(72, 1, true);
  expect(() => reduceRows(undefined, b)).toThrow(/discontinuity/);
  v.setUint16(6, 4, true);
  const impossible = b.slice(0);
  new DataView(impossible).setFloat64(32, 1e30, true);
  expect(() => reduceRows(undefined, impossible)).toThrow(/frequency axis/);
  const first = reduceRows(undefined, b);
  expect(first.rowSeconds).toBe(.5);
  expect(() => reduceRows(undefined, b.slice(0, 87))).toThrow();
  expect(() => reduceRows(first, b)).toThrow();
  for (const [offset, value] of [[80, 0x7fc00000], [8, 65537], [20, 17], [76, 1], [60, 0xffffffff]]) {
    const bad = b.slice(0);
    new DataView(bad).setUint32(offset, value, true);
    expect(() => reduceRows(undefined, bad)).toThrow();
  }
});
