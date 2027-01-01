// SPDX-License-Identifier: MIT
import uPlot from 'uplot';
import type { Range } from './matrix.js';

export type SeriesOptions = Omit<uPlot.Options, 'mode' | 'data' | 'series'> & { series?: uPlot.Series[] };
export interface SeriesPlot {
  /** Borrow immutable columns until the next successful setData or destroy. */
  setData(columns: uPlot.AlignedData, resetScales?: boolean): void;
  setRange(axis: 'x' | 'y', range: Range): void;
  resize(width: number, height: number): void;
  destroy(): void;
}

export interface UPlotSeriesPlot extends SeriesPlot {
  /** Advanced uPlot hooks and coordinates. Manage buffers and lifetime via the handle. */
  readonly chart: uPlot;
}

/** Raster overlays interpret screen positions on linear, unrotated x/y scales only. */
export function requireLinearAxes({ scales }: SeriesOptions) {
  for (const [key, axis] of Object.entries(scales ?? {})) {
    if (!axis || !['x', 'y'].includes(key) || (axis.distr ?? 1) !== 1 ||
        (axis.dir ?? 1) !== 1 || axis.ori !== undefined || axis.time || axis.from) {
      throw RangeError('Expected linear x/y scales with default orientation');
    }
  }
}

// Both aligned and faceted charts must drop borrowed buffers synchronously.
// uPlot can have a draw microtask outstanding when the host unmounts.
export function seriesHandle(chart: uPlot, empty: uPlot.AlignedData,
                             layout = (columns: uPlot.AlignedData) => columns,
                             dispose?: () => void): UPlotSeriesPlot {
  let destroyed = false;
  function requireLive() {
    if (destroyed) throw Error('Plot has been destroyed');
  }
  return {
    chart,
    setData(columns, resetScales = true) {
      requireLive();
      if (columns.length !== empty.length || columns.some(values => values.length !== columns[0].length)) {
        throw new RangeError('Expected one aligned column per series, including x');
      }
      chart.setData(layout(columns), resetScales);
    },
    setRange(axis, [min, max]) {
      requireLive();
      if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) throw RangeError('Invalid axis range');
      chart.setScale(axis, { min, max });
    },
    resize(width, height) {
      requireLive();
      chart.setSize({ width, height });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      dispose?.();
      try { chart.setData(layout(empty), false); }
      finally { chart.destroy(); }
    },
  };
}

export function createLinePlot(root: HTMLElement, options: SeriesOptions): UPlotSeriesPlot {
  const series = options.series ?? [{}, { stroke: '#3b82f6' }];
  if (series.length < 2) throw new RangeError('A line plot requires x and at least one y series');
  const empty: uPlot.AlignedData = [[], ...series.slice(1).map(() => [])];
  const chart = new uPlot({
    ...options, mode: 1, series,
    scales: { ...options.scales, x: { time: false, ...options.scales?.x } },
  }, empty, root);
  return seriesHandle(chart, empty);
}
