import { expect, it } from 'vitest';
import { waterfallHover } from './waterfall-geometry';

it('reports the displayed row and exact frequency at cell boundaries and the last pixel', () => {
  const image = { width: 2, height: 2, values: Float32Array.of(1, 2, 3, 4), xAxis: Float64Array.of(1e9, 1e9 + .125) };
  expect(waterfallHover(image, .5, .25)).toEqual({ row: 0, column: 1, frequency: 1e9 + .125, value: 2 });
  expect(waterfallHover(image, 1, 1).value).toBe(4);
  expect(waterfallHover(image, 0, 0).value).toBe(1);
});
