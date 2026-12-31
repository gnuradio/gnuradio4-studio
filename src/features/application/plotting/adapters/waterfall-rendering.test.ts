import { expect, it } from 'vitest';
import { colorize } from '../../../../../sdk/plotting/canvas';
import { colorTable, type Palette } from '../../../../../sdk/plotting/palette';

it('preserves waterfall palette endpoints and interpolates the middle within one color level', () => {
  function pixels(palette: Palette) {
    const colors = new Uint32Array(3);
    colorize(Float32Array.of(0, 5, 10), colors, colorTable(palette), [0, 10]);
    return Array.from(new Uint8Array(colors.buffer));
  }
  expect(pixels('turbo').slice(0, 4)).toEqual([8, 17, 32, 255]);
  expect(pixels('turbo').slice(-4)).toEqual([238, 70, 61, 255]);
  expect(pixels('grayscale')).toEqual([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
  const middle = pixels('viridis').slice(4, 7);
  [47, 106, 141].forEach((v, i) => expect(Math.abs(middle[i] - v)).toBeLessThanOrEqual(1));
});
