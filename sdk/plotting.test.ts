// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { Matrix } from './plotting/matrix';
import { colorTable } from './plotting/palette';
import { changedRows, colorize } from './plotting/canvas';

describe('waterfall history', () => {
  const frequencies = Float64Array.of(1e9, 1e9 + 0.125);
  const frame = () => ({ columns: 2, rows: 3, values: Float32Array.of(1, 2, 3, 4, 5, 6), frequencies });
  it('isolates snapshots by default and borrows without mutating a caller on append', () => {
    const input = frame();
    const copy = new Matrix(input, false);
    const borrowed = new Matrix(input, true);
    expect(copy.values).not.toBe(input.values);
    expect(borrowed.values).toBe(input.values);
    borrowed.append(Float32Array.of(7, 8));
    expect(borrowed.sample(1, 2)).toEqual({ value: 8, frequency: frequencies[1] });
    expect(borrowed.sample(0, 0)?.value).toBe(3);
    expect(input.values).toEqual(copy.values);
  });
  it('uploads only changed rows across wrap and retains the newest rows of long batches', () => {
    const history = new Matrix(frame(), false);
    history.append(Float32Array.of(7, 8, 9, 10));
    const changed = history.append(Float32Array.of(11, 12, 13, 14));
    const regions: number[][] = [];
    changedRows(history, changed, (start, count) => regions.push([start, count]));
    expect(regions).toEqual([[2, 1], [0, 1]]);
    expect([0, 1, 2].map(row => history.sample(0, row)?.value)).toEqual([9, 11, 13]);
    history.append(Float32Array.of(1, 2, 3, 4, 5, 6, 7, 8));
    expect(history.sample(0, 0)?.value).toBe(3);
    expect(history.sample(2, 0)).toBeUndefined();
    expect(() => history.append(Float32Array.of(10))).toThrow();
    expect(() => new Matrix({ ...frame(), columns: 4 }, true)).toThrow();
  });
  it('maps dynamic range, missing values and constant fields to deterministic pixels', () => {
    const pixels = new Uint32Array(4);
    const table = colorTable('grayscale');
    colorize(Float32Array.of(-150, -50, 10, NaN), pixels, table, [-100, 0]);
    expect(Array.from(new Uint8Array(pixels.buffer))).toEqual([0,0,0,255,128,128,128,255,255,255,255,255,0,0,0,0]);
    colorize(Float32Array.of(5), pixels, table, [5, 5]);
    expect(pixels[0]).toBe(table[2048]);
  });
});

it('detaches a borrowed matrix even for an overlapping full replacement and preserves bin labels', () => {
  const values = Float32Array.of(1, 2, 3, 4);
  const frequencies = Float64Array.of(1e9, 1e9 + .125);
  const matrix = new Matrix({ values, columns: 2, rows: 2, frequencies }, true);
  matrix.append(values);
  values.fill(-1);
  expect(matrix.sample(1, 1)).toEqual({ value: 4, frequency: 1e9 + .125 });
  expect(matrix.frequencies).toBe(frequencies);
  const copy = new Matrix({ values, columns: 2, rows: 2, frequencies }, false);
  values.fill(0);
  frequencies.fill(0);
  expect(copy.sample(1, 1)).toEqual({ value: -1, frequency: 1e9 + .125 });
});
