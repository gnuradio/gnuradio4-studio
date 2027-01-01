import { formatFrequencyTicks, frequencyDisplayUnit } from './plot-axis-format';
import type { PlotImageFrame } from '../model/types';

export function waterfallScale(image: PlotImageFrame) {
  const bins = image.xAxis;
  const step = bins && bins[1] - bins[0];
  const regular = bins && image.axisName !== 'Bin' && (bins.length === 1 ||
    (step && bins.every((value, i) => Math.abs(value - bins[0] - step * i) <= Math.abs(step) * 1e-6 + Math.abs(value) * Number.EPSILON)));
  if (!regular) return { start: 1, end: image.width, label: 'Bin' };
  if (image.axisUnit === 'Hz') {
    const last = bins[bins.length - 1];
    const { scale, unit } = frequencyDisplayUnit(bins[0], last);
    const [start, end] = formatFrequencyTicks([bins[0], last, bins[1] ?? last], scale);
    return { start, end, label: unit };
  }
  return { start: bins[0], end: bins[bins.length - 1], label: image.axisUnit ?? image.axisName ?? 'Bin center' };
}

export function waterfallHover(image: PlotImageFrame, x: number, y: number) {
  const column = Math.max(0, Math.min(image.width - 1, Math.floor(x * image.width)));
  const row = Math.max(0, Math.min(image.height - 1, Math.floor(y * image.height)));
  return { row, column, frequency: image.xAxis?.[column], value: image.history
    ? image.history.rows[row - image.height + image.history.rows.length]?.[column] ?? NaN
    : image.values[row * image.width + column] };
}
