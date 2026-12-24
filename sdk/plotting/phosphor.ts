// SPDX-License-Identifier: MIT
import uPlot from 'uplot';
import { Matrix, type Range } from './matrix.js';
import { colorTable, LEVELS, type Palette } from './palette.js';
import { createLinePlot, type SeriesOptions, requireLinearAxes, type UPlotSeriesPlot } from './series.js';
import type { Renderer } from './surface.js';
import { rasterSurface } from './waterfall.js';

export interface PhosphorOptions {
  intensity?: number;
  decayMs?: number;
  palette?: Palette;
  renderer?: Renderer;
}

function intensityColors(palette: Palette) {
  const bytes = new Uint8ClampedArray(colorTable(palette).slice().buffer);
  const background = [2, 6, 18];
  for (let i = 0; i < LEVELS; i++) {
    const weight = Math.pow(i / (LEVELS - 1), .82);
    for (let j = 0; j < 3; j++) {
      bytes[i * 4 + j] = background[j] * (1 - weight) + weight * bytes[i * 4 + j];
    }
  }
  return new Uint32Array(bytes.buffer);
}

const halo = [.22, .42, .68, 1, .68, .42, .22];

// Bin in visible pixels, retaining the strongest hit at each power level.
// This bounds decay and color work by viewport size even for very large FFTs.
export function accumulate(field: Matrix, data: uPlot.AlignedData, x: Range, y: Range,
                           intensity: number, decay: number) {
  const { columns, rows, values } = field;
  if (decay < 1) {
    for (let i = 0; i < values.length; i++) values[i] *= decay;
  }
  const sx = columns / (x[1] - x[0]);
  const sy = 1 / (y[1] - y[0]);
  const xs = data[0], ys = data[1];
  for (let i = 0; i < xs.length; i++) {
    const value = ys[i];
    if (value == null || !Number.isFinite(value) || !Number.isFinite(xs[i]) ||
        xs[i] < x[0] || xs[i] > x[1] || value < y[0] || value > y[1]) continue;
    const unit = (value - y[0]) * sy;
    const column = Math.min(columns - 1, Math.floor((xs[i] - x[0]) * sx));
    const center = Math.max(0, Math.min(rows - 1, Math.floor((1 - unit) * rows)));
    const power = intensity * Math.min(1, unit * intensity);
    for (let j = 0; j < halo.length; j++) {
      const row = center + j - 3;
      if (row < 0 || row >= rows) continue;
      const index = row * columns + column;
      values[index] = Math.max(values[index], power * halo[j]);
    }
  }
}

export interface PhosphorPlot extends UPlotSeriesPlot {
  /** Decay clock in monotonic milliseconds. Only the first y trace accumulates. */
  setData(columns: uPlot.AlignedData, resetScales?: boolean, timestampMs?: number): void;
}

export function createPhosphorPlot(root: HTMLElement, options: SeriesOptions, style: PhosphorOptions = {}): PhosphorPlot {
  requireLinearAxes(options);
  const table = intensityColors(style.palette ?? 'turbo');
  const intensity = Math.max(0, style.intensity ?? 1.1);
  const decayMs = Math.max(1, style.decayMs ?? 1024);
  let surface: ReturnType<typeof rasterSurface> | undefined;
  let field: Matrix | undefined;
  let previousX: Range | undefined, previousY: Range | undefined;
  let stamp = 0, last = 0, dirty = true, destroyed = false;
  function draw(chart: uPlot) {
    if (destroyed) return;
    const { width, height } = chart.bbox;
    const x: Range = [chart.scales.x.min!, chart.scales.x.max!];
    const y: Range = [chart.scales.y.min!, chart.scales.y.max!];
    const visible = chart.series[1].show && chart.data[0].length > 0;
    chart.under.hidden = !visible;
    if (!visible || width <= 0 || height <= 0 || !(x[1] > x[0]) || !(y[1] > y[0])) return;
    const columns = Math.max(1, Math.round(width)), rows = 128;
    // Never show persistence at an obsolete frequency or power coordinate.
    const reset = !field || columns !== field.columns || previousX?.[0] !== x[0] || previousX[1] !== x[1] ||
      previousY?.[0] !== y[0] || previousY[1] !== y[1];
    if (reset || !field) {
      const values = new Float32Array(columns * rows);
      // Preserve history when autoscale shifts the power range or the pane resizes.
      // A retune replaces the field instead of smearing the previous channel.
      if (field && previousY && previousX?.[0] === x[0] && previousX[1] === x[1]) {
        for (let r = 0; r < rows; r++) {
          const power = previousY[1] - (r + .5) / rows * (previousY[1] - previousY[0]);
          const dest = Math.floor(rows * (y[1] - power) / (y[1] - y[0]));
          if (dest < 0 || dest >= rows) continue;
          for (let c = 0; c < columns; c++) {
            const src = Math.floor((c + .5) * field.columns / columns);
            const target = dest * columns + c;
            values[target] = Math.max(values[target], field.values[r * field.columns + src]);
          }
        }
      }
      field = new Matrix({ columns, rows, values }, true);
      previousX = x;
      previousY = y;
    }
    surface ??= rasterSurface(chart.under, style.renderer);
    surface.resize(width / uPlot.pxRatio, height / uPlot.pxRatio, uPlot.pxRatio);
    if (!reset && !dirty) return;
    dirty = false;
    accumulate(field, chart.data, x, y, intensity, Math.exp(-Math.max(0, stamp - last) / decayMs));
    last = stamp;
    surface.paint({ matrix: field, range: [0, 1], table, changed: rows }, columns * rows >= 262144);
  }
  const plot = createLinePlot(root, {
    ...options,
    hooks: { ...options.hooks, draw: [...(options.hooks?.draw ?? []), draw] },
  });
  return {
    ...plot,
    setData(columns, resetScales, timestamp = performance.now()) {
      if (!Number.isFinite(timestamp)) throw RangeError('Invalid phosphor timestamp');
      plot.setData(columns, resetScales);
      dirty = true;
      stamp = timestamp;
    },
    destroy() {
      destroyed = true;
      surface?.destroy();
      field = undefined;
      plot.destroy();
    },
  };
}
