// SPDX-License-Identifier: MIT
import type { Matrix, Range } from './matrix.js';
import { LEVELS } from './palette.js';

function pixel(value: number, table: Uint32Array, min: number, scale: number) {
  if (!Number.isFinite(value)) return 0;
  return table[scale ? Math.round(Math.max(0, Math.min(LEVELS - 1, (value - min) * scale))) : LEVELS / 2];
}

export function colorize(values: Float32Array, pixels: Uint32Array, table: Uint32Array,
                         [min, max]: Range, start = 0, end = values.length) {
  const scale = max === min ? 0 : (LEVELS - 1) / (max - min);
  for (let i = start; i < end; i++) {
    pixels[i] = pixel(values[i], table, min, scale);
  }
}

export function changedRows(matrix: Matrix, count: number, upload: (start: number, rows: number) => void) {
  if (count === matrix.rows) return upload(0, count);
  const start = (matrix.first + matrix.rows - count) % matrix.rows;
  const first = Math.min(count, matrix.rows - start);
  if (first) upload(start, first);
  if (first < count) upload(0, count - first);
}

export function canvasRaster(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Canvas 2D unavailable');
  let image: ImageData;
  let target: Uint32Array;
  let pixels: Uint32Array | undefined;
  let indices: Uint32Array;
  let previousColumns = 0, left = 0, right = 1;
  return (matrix: Matrix, range: Range, table: Uint32Array, changed: number, [start, end]: Range = [0, 1]) => {
    const { columns, rows, first, values } = matrix;
    const { width, height } = canvas;
    if (!image || image.width !== width || image.height !== height) {
      image = ctx.createImageData(width, height);
      target = new Uint32Array(image.data.buffer);
    }
    // drawImage rounds ties differently across browsers, especially at the
    // ring seam. Map pixel centers to half-open bins like the GPU and hover.
    if (!indices || indices.length !== width || previousColumns !== columns || left !== start || right !== end) {
      left = start;
      right = end;
      indices = Uint32Array.from({ length: width }, (_, x) =>
        Math.min(columns - 1, Math.floor(left * columns + (x + .5) * columns * (right - left) / width)));
      previousColumns = columns;
    }
    // Cache small rasters for incremental row uploads. For large inputs only
    // visit visible cells, without allocating a source-sized canvas.
    if (values.length <= 2 * 1024 * 1024) {
      if (pixels?.length !== values.length) {
        pixels = new Uint32Array(values.length);
        changed = rows;
      }
      const cache = pixels;
      changedRows(matrix, changed, (start, count) => {
        colorize(values, cache, table, range, start * columns, (start + count) * columns);
      });
    } else {
      pixels = undefined;
    }
    const [lo, hi] = range;
    const scale = lo === hi ? 0 : (LEVELS - 1) / (hi - lo);
    for (let y = 0; y < height; y++) {
      const offset = ((first + Math.floor((y + .5) * rows / height)) % rows) * columns;
      if (pixels) {
        for (let x = 0; x < width; x++) target[y * width + x] = pixels[offset + indices[x]];
      } else {
        for (let x = 0; x < width; x++) {
          target[y * width + x] = pixel(values[offset + indices[x]], table, lo, scale);
        }
      }
    }
    ctx.putImageData(image, 0, 0);
  };
}
