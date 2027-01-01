// SPDX-License-Identifier: MIT
import { Matrix, validateRange, type Range, type WaterfallFrame } from './matrix.js';
import { colorTable, type Palette } from './palette.js';
import { canvasRaster } from './canvas.js';
import { createSurface, type Renderer } from './surface.js';
import { texturePainter, type Raster } from './texture.js';

export interface WaterfallOptions {
  renderer?: Renderer;
  palette?: Palette;
  range?: Range;
  /** Borrow immutable Float32 values and Float64 frequencies until replacement or destroy. */
  borrow?: boolean;
}

export function createWaterfall(root: HTMLElement, options: WaterfallOptions = {}) {
  const defaultRange: Range = options.range ? [...options.range] : [-140, 10];
  const borrow = options.borrow === true;
  let destroyed = false;
  validateRange(defaultRange);
  const table = colorTable(options.palette ?? 'turbo');
  let range = defaultRange;
  let windowX: Range = [0, 1];
  let matrix: Matrix | undefined;
  const surface = rasterSurface(root, options.renderer);
  function paint(matrix: Matrix, changed: number) {
    const frame = { matrix, range, table, changed, windowX };
    surface.paint(frame, matrix.values.length >= 262144 || (changed > 0 && changed < matrix.rows));
    frame.changed = 0;
  }
  return {
    get renderer() { return surface.renderer; },
    setFrame(frame: WaterfallFrame) {
      if (destroyed) throw Error('Plot has been destroyed');
      const bounds = frame.range ?? defaultRange;
      validateRange(bounds);
      matrix = new Matrix(frame, borrow);
      range = [bounds[0], bounds[1]];
      paint(matrix, matrix.rows);
    },
    appendRows(values: Float32Array, bounds?: Range) {
      if (!matrix) throw Error('Set a waterfall frame before appending rows');
      if (!values.length) return;
      if (bounds) validateRange(bounds);
      const changed = matrix.append(values);
      const recolor = bounds && (range[0] !== bounds[0] || range[1] !== bounds[1]);
      if (bounds) range = [bounds[0], bounds[1]];
      // Canvas caches colorized pixels. GPU textures contain raw float cells.
      paint(matrix, recolor && surface.renderer === 'canvas' ? matrix.rows : changed);
    },
    /** Visible fraction of the column extent, measured from its left edge.
     * Changes sampling only. Coordinates passed to sample remain absolute. */
    setWindowX(start = 0, end = 1) {
      if (destroyed) throw Error('Plot has been destroyed');
      if (!(start >= 0 && start < end && end <= 1)) throw RangeError('Invalid raster window');
      if (windowX[0] === start && windowX[1] === end) return;
      windowX = [start, end];
      if (matrix) paint(matrix, 0);
    },
    sample(column: number, row: number) {
      return matrix?.sample(column, row);
    },
    resize: surface.resize,
    destroy() {
      destroyed = true;
      matrix = undefined;
      surface.destroy();
    },
  };
}

export function rasterSurface(root: HTMLElement, renderer: Renderer = 'auto') {
  return createSurface<Raster>(root, renderer, canvas => {
    const render = canvasRaster(canvas);
    return {
      draw({ matrix, range, table, changed, windowX }, full) {
        render(matrix, range, table, full ? matrix.rows : changed, windowX);
      },
    };
  }, texturePainter);
}
