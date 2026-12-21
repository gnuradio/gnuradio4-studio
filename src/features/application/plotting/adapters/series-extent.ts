import type uPlot from 'uplot';
import type { PlotViewSpec } from '../model/types';

// Scan in place. Flattening or spreading large FFTs can exceed the JS argument limit.
export function seriesExtent(columns: readonly ArrayLike<number | null | undefined>[]) {
  let min = Infinity;
  let max = -Infinity;
  for (const column of columns) {
    for (let i = 0; i < column.length; i++) {
      const value = column[i];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  if (min > max) return null;
  if (min === max) {
    const padding = Math.abs(min) * 0.01 || 1;
    return { min: min - padding, max: max + padding };
  }
  return { min, max };
}

type Ranges = Pick<PlotViewSpec, 'xRange' | 'yRange'>;

export function applyExplicitScales(chart: uPlot, ranges: Ranges) {
  for (const axis of ['x', 'y'] as const) {
    const range = axis === 'x' ? ranges.xRange : ranges.yRange;
    if (range?.auto === false) chart.setScale(axis, { min: range.min ?? 0, max: range.max ?? 1 });
  }
}

export function applyDataUpdateScales(chart: uPlot, data: uPlot.AlignedData, ranges: Ranges) {
  applyExplicitScales(chart, ranges);
  if (ranges.xRange?.auto !== false) {
    const extent = seriesExtent([data[0]]);
    if (extent) chart.setScale('x', extent);
  }
  if (ranges.yRange?.auto !== false) {
    const extent = seriesExtent(data.slice(1));
    if (extent) chart.setScale('y', extent);
  }
}
