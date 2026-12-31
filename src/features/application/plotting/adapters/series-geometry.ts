import type uPlot from 'uplot';
import type { PlotAxisMode, PlotSeriesFrame, PlotViewSpec } from '../model/types';

export const X_SCALE_KEY = 'x';
export const Y_SCALE_KEY = 'y';

type NumericRange = {
  min: number;
  max: number;
};

export type ViewRanges = {
  x?: NumericRange;
  y?: NumericRange;
};

type Samples = PlotSeriesFrame['y'];
function tail(values: Samples, length: number): Samples {
  if (length >= values.length) return values;
  return Array.isArray(values) ? values.slice(-length) : values.subarray(-length);
}

export type NormalizedTimeseriesData = {
  x: Samples;
  yBySeries: Samples[];
  labels: string[];
};

export function normalizeSeriesData(
  series: PlotSeriesFrame[] | undefined,
  xMode: PlotViewSpec['xMode'],
  windowSize: number | undefined,
  xyRenderMode: 'line' | 'scatter',
  sampleAxis?: number[],
): NormalizedTimeseriesData {
  if (!series || series.length === 0) {
    return { x: [], yBySeries: [], labels: [] };
  }

  const yArrays = series.map((item) => item.y);
  const maxLen = yArrays.reduce((max, values) => Math.max(max, values.length), 0);
  const fixedSampleWindow =
    xMode === 'sample-index' && typeof windowSize === 'number' && Number.isFinite(windowSize) && windowSize > 0
      ? Math.floor(windowSize)
      : undefined;
  const targetLen = fixedSampleWindow ?? maxLen;
  const useSourceX = xMode === 'xy' || xMode === 'time' || xMode === 'frequency';
  const xFromSource = useSourceX && series[0].x ? series[0].x : undefined;
  if (xyRenderMode === 'scatter' && xFromSource) {
    return { x: xFromSource, yBySeries: yArrays, labels: series.map(item => item.label || item.id) };
  }
  const x =
    xFromSource && xFromSource.length > 0
      ? tail(xFromSource, targetLen)
      : sampleAxis?.length === targetLen ? sampleAxis : Array.from({ length: targetLen }, (_, i) => i);

  const yBySeries = yArrays.map((values) => {
    const trimmed = tail(values, targetLen);
    if (trimmed.length === targetLen) {
      return trimmed;
    }
    const padded = Array.from({ length: targetLen }, () => Number.NaN);
    const offset = 0;
    trimmed.forEach((value, index) => {
      padded[offset + index] = value;
    });
    return padded;
  });

  return {
    x,
    yBySeries,
    labels: series.map((item) => item.label || item.id),
  };
}

export function assertTimeseriesAdapterShape(normalized: NormalizedTimeseriesData): void {
  if (normalized.yBySeries.length !== normalized.labels.length) {
    throw new Error(
      `Timeseries adapter shape mismatch: labels=${normalized.labels.length} series=${normalized.yBySeries.length}`,
    );
  }
  for (let index = 0; index < normalized.yBySeries.length; index += 1) {
    const y = normalized.yBySeries[index];
    if (y.length !== normalized.x.length) {
      throw new Error(
        `Timeseries adapter shape mismatch: x.length=${normalized.x.length}, y[${index}].length=${y.length}, label=${normalized.labels[index]}`,
      );
    }
  }
}

function colorWithAlpha(hexColor: string, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  const encoded = Math.round(clamped * 255)
    .toString(16)
    .padStart(2, '0');
  return `${hexColor.slice(0, 7)}${encoded}`;
}

export function buildSeriesOptions(
  labels: string[],
  palette: readonly string[],
  mode: 'line' | 'scatter',
  pointSize?: number,
  pointAlpha?: number,
): uPlot.Series[] {
  return [
    {},
    ...labels.map((label, index) => {
      const color = palette[index % palette.length];
      return {
        label,
        dash: mode === 'line' && index % 2 ? [7, 3] : undefined,
        stroke: mode === 'scatter' ? colorWithAlpha(color, 0) : color,
        width: mode === 'scatter' ? 1 : 1.8,
        points: {
          show: mode === 'scatter',
          size: pointSize && Number.isFinite(pointSize) ? Math.max(2, pointSize) : 4,
          width: mode === 'scatter' ? 2 : 1,
          stroke: color,
          fill: mode === 'scatter' ? colorWithAlpha(color, pointAlpha ?? 0.9) : color,
        },
      } satisfies uPlot.Series;
    }),
  ];
}

export function buildEmptyAlignedData(seriesCount: number): uPlot.AlignedData {
  return Array.from({ length: seriesCount + 1 }, () => []) as unknown as uPlot.AlignedData;
}

export function buildTimeseriesScaleOptions(xMode: PlotViewSpec['xMode']): uPlot.Options['scales'] {
  return {
    x: { time: xMode === 'time' },
    y: {},
  };
}

export function shouldAutoscaleOnDataUpdate(
  ranges: Pick<PlotViewSpec, 'xRange' | 'yRange'>,
  hasCustomView: boolean,
): boolean {
  return !hasCustomView && ranges.xRange?.auto !== false && ranges.yRange?.auto !== false;
}

export function includesAxis(mode: PlotAxisMode | undefined, scaleKey: 'x' | 'y'): boolean {
  const resolved = mode ?? 'x';
  return resolved === scaleKey || resolved === 'xy';
}

function zoomRangeAroundAnchor(min: number, max: number, anchor: number, factor: number): { min: number; max: number } | null {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(anchor) || !Number.isFinite(factor) || factor <= 0) {
    return null;
  }
  const span = max - min;
  if (span <= 0) {
    return null;
  }
  const nextSpan = span * factor;
  const ratio = (anchor - min) / span;
  return {
    min: anchor - nextSpan * ratio,
    max: anchor + nextSpan * (1 - ratio),
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function deriveWheelZoomRanges(chart: uPlot, event: WheelEvent, mode: PlotAxisMode | undefined): ViewRanges {
  const factor = event.deltaY < 0 ? 0.82 : 1.22;
  const rect = chart.over.getBoundingClientRect();
  const cursorLeft = clamp(event.clientX - rect.left, 0, rect.width);
  const cursorTop = clamp(event.clientY - rect.top, 0, rect.height);
  const ranges: ViewRanges = {};

  if (includesAxis(mode, 'x')) {
    const scale = chart.scales[X_SCALE_KEY];
    const anchor = chart.posToVal(cursorLeft, X_SCALE_KEY);
    const next = zoomRangeAroundAnchor(scale.min ?? 0, scale.max ?? 1, anchor, factor);
    if (next) {
      ranges.x = next;
    }
  }

  if (includesAxis(mode, 'y')) {
    const scale = chart.scales[Y_SCALE_KEY];
    const anchor = chart.posToVal(cursorTop, Y_SCALE_KEY);
    const next = zoomRangeAroundAnchor(scale.min ?? 0, scale.max ?? 1, anchor, factor);
    if (next) {
      ranges.y = next;
    }
  }

  return ranges;
}

export function deriveDragZoomRanges(
  chart: uPlot,
  start: { left: number; top: number },
  end: { left: number; top: number },
  mode: PlotAxisMode,
): ViewRanges {
  const x0 = Math.min(start.left, end.left);
  const x1 = Math.max(start.left, end.left);
  const y0 = Math.min(start.top, end.top);
  const y1 = Math.max(start.top, end.top);
  const ranges: ViewRanges = {};

  if (includesAxis(mode, 'x') && x1 - x0 >= 3) {
    ranges.x = {
      min: chart.posToVal(x0, X_SCALE_KEY),
      max: chart.posToVal(x1, X_SCALE_KEY),
    };
  }

  if (includesAxis(mode, 'y') && y1 - y0 >= 3) {
    ranges.y = {
      min: chart.posToVal(y1, Y_SCALE_KEY),
      max: chart.posToVal(y0, Y_SCALE_KEY),
    };
  }

  return ranges;
}

export function hasViewRanges(ranges: ViewRanges): boolean {
  return Boolean(ranges.x || ranges.y);
}

export function panRangesByPixels(
  ranges: ViewRanges,
  deltaX: number,
  deltaY: number,
  width: number,
  height: number,
  mode: PlotAxisMode,
): ViewRanges {
  const next: ViewRanges = {};
  if (includesAxis(mode, 'x') && ranges.x && width > 0) {
    const shift = -deltaX * (ranges.x.max - ranges.x.min) / width;
    next.x = {
      min: ranges.x.min + shift,
      max: ranges.x.max + shift,
    };
  }
  if (includesAxis(mode, 'y') && ranges.y && height > 0) {
    const shift = deltaY * (ranges.y.max - ranges.y.min) / height;
    next.y = {
      min: ranges.y.min + shift,
      max: ranges.y.max + shift,
    };
  }
  return next;
}

export function applyViewRanges(chart: uPlot, ranges: ViewRanges): void {
  chart.batch(() => {
    if (ranges.x) {
      chart.setScale(X_SCALE_KEY, ranges.x);
    }
    if (ranges.y) {
      chart.setScale(Y_SCALE_KEY, ranges.y);
    }
  });
}


// Expand the narrower domain, preserving the requested bounds and both centers.
export function equalUnits(x: NumericRange, y: NumericRange, width: number, height: number) {
  if (width <= 0 || height <= 0) return { x, y };
  const unit = Math.max((x.max - x.min) / width, (y.max - y.min) / height);
  const expand = ({ min, max }: NumericRange, length: number) =>
    ({ min: (min + max - length * unit) / 2, max: (min + max + length * unit) / 2 });
  return { x: expand(x, width), y: expand(y, height) };
}
