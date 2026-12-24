import { describe, expect, it } from 'vitest';
import { Matrix } from '../../../../../sdk/plotting/matrix';
import { accumulate } from '../../../../../sdk/plotting/phosphor';

describe('phosphor spectrum rendering', () => {
  function field() {
    return new Matrix({ columns: 3, rows: 16, values: new Float32Array(48) }, true);
  }

  it('places high power at the top and stamps neighboring cells with a weaker halo', () => {
    const buffer = field();
    accumulate(buffer, [[0, 1, 2], [0, .5, 1]], [0, 2], [0, 1], 1, 1);
    expect(buffer.values[2]).toBe(1);
    expect(buffer.values[5]).toBeCloseTo(.68);
    expect(buffer.values[47]).toBe(0);
    expect(buffer.values[25]).toBe(.5);
  });

  it('decays in place and retains multiple power levels within one displayed RF bin', () => {
    const buffer = field();
    const previous = buffer.values;
    const x = Float64Array.of(1e9, 1e9 + .01, 1e9 + .125);
    accumulate(buffer, [x, [.25, 1, .5]], [1e9, 1e9 + .25], [0, 1], 1, 1);
    expect(buffer.values[0]).toBe(1);
    expect(buffer.values[36]).toBe(.25);
    expect(buffer.values[25]).toBe(.5);
    accumulate(buffer, [[1e9], [.5]], [1e9, 1e9 + .25], [0, 1], 1, .25);
    expect(buffer.values).toBe(previous);
    expect(buffer.values[0]).toBe(.25);
    expect(buffer.values[24]).toBe(.5);
  });

  it('ignores out-of-view samples and respects intensity', () => {
    const buffer = field();
    accumulate(buffer, [[-1, 0, 1, 2], [1, NaN, 1, 2]], [0, 2], [0, 1], .5, 1);
    expect(buffer.values[0]).toBe(0);
    expect(buffer.values[1]).toBe(.25);
    expect(buffer.values[2]).toBe(0);
  });
});
