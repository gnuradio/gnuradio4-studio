import type { WorkspacePanelViewModel } from '../../../workspace/workspace-view';
import type { PhosphorSpectrumTuning, PlotPanelSpec } from './types';
import { resolveStudioPlotStyle } from './plot-style';

type PlotParameterValue = string | number | boolean | null;
type PlotParameterMap = Readonly<Record<string, PlotParameterValue>>;

// Scalar timeseries metadata remains graph/block-owned.
// Accepted optional keys from node parameters:
// - plot_title | title
// - x_label | xlabel
// - y_label | ylabel
// - series_labels | channel_labels (comma-separated)
function readParameterValue(parameters: PlotParameterMap | undefined, keys: readonly string[]): PlotParameterValue | undefined {
  if (!parameters) {
    return undefined;
  }

  for (const key of keys) {
    const value = parameters[key];
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
      continue;
    }

    if (value !== null && value !== undefined) {
      return value;
    }
  }

  return undefined;
}

function readTextParameterValue(parameters: PlotParameterMap | undefined, keys: readonly string[]): string | undefined {
  const value = readParameterValue(parameters, keys);
  return typeof value === 'string' ? value : undefined;
}

function parseSeriesLabels(parameters: PlotParameterMap | undefined): string[] | undefined {
  const raw = readTextParameterValue(parameters, ['series_labels', 'channel_labels']);
  if (!raw) {
    return undefined;
  }
  const labels = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  return labels.length > 0 ? labels : undefined;
}

function parseSeriesCount(parameters: PlotParameterMap | undefined): number | undefined {
  const raw = readParameterValue(parameters, ['n_inputs', 'channels']);
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 4096) {
    return undefined;
  }
  return parsed;
}

function buildDefaultSeriesLabels(channelCount: number | undefined): string[] | undefined {
  if (!channelCount || channelCount <= 1) {
    return undefined;
  }
  return Array.from({ length: channelCount }, (_, index) => `ch${index}`);
}

function parseWindowSize(parameters: PlotParameterMap | undefined): number | undefined {
  const raw = readParameterValue(parameters, ['window_size']);
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed) || (parsed !== -1 && parsed <= 0)) {
    return undefined;
  }
  return parsed;
}

function parsePositiveInteger(parameters: PlotParameterMap | undefined, keys: readonly string[]): number | undefined {
  const raw = readParameterValue(parameters, keys);
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return undefined;
  }
  return parsed;
}

function parseBooleanValue(raw: PlotParameterValue | undefined): boolean | undefined {
  if (typeof raw === 'boolean') {
    return raw;
  }
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  return undefined;
}

function parseOptionalNumber(parameters: PlotParameterMap | undefined, keys: readonly string[]): number | undefined {
  const raw = readParameterValue(parameters, keys);
  if (raw === undefined || raw === null || raw === '') {
    return undefined;
  }
  const parsed = Number.parseFloat(String(raw));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function hasValidManualRange(min: number | undefined, max: number | undefined): boolean {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return false;
  }
  return (max as number) !== (min as number);
}

function normalizeManualRange(
  min: number | undefined,
  max: number | undefined,
): { min: number; max: number } | undefined {
  if (!hasValidManualRange(min, max)) {
    return undefined;
  }

  return {
    min: Math.min(min as number, max as number),
    max: Math.max(min as number, max as number),
  };
}

export function derivePlotPanelSpec(entry: WorkspacePanelViewModel): PlotPanelSpec | null {
  const { panel, nodeParameters } = entry;
  if (panel.kind === 'control') return null;
  const view = panel.visualizationId;
  const isWaterfall = view === 'builtin.waterfall';
  const isHistogram = view === 'builtin.phosphor';
  const isPowerSpectrum = view === 'builtin.spectrum' || isHistogram;
  const isSeries2D = view === 'builtin.xy' || view === 'builtin.dataset';
  if (!isWaterfall && !isPowerSpectrum && !isSeries2D && view !== 'builtin.series') return null;

  const complexXY = view === 'builtin.xy' && /complex/.test(entry.nodeBlockTypeId ?? '');
  const style = panel.plotStyle;
  const title = panel.title?.trim() || readTextParameterValue(nodeParameters, ['plot_title', 'title']) ||
    entry.nodeDisplayName || panel.nodeId;
  const xLabel = style?.xLabel ?? readTextParameterValue(nodeParameters, ['x_label', 'xlabel']) ??
    (view === 'builtin.series' ? 'sample' : complexXY ? 'Real (I)' : undefined);
  // Legacy spectrum labels often included a hardcoded unit. Keep the
  // quantity and let the received frame supply units when available.
  const legacyY = readTextParameterValue(nodeParameters, ['y_label', 'ylabel']);
  const yLabel = style?.yLabel ?? (isPowerSpectrum ? legacyY?.replace(/\s*\((dB|power)\)$/i, '') : legacyY) ??
    (view === 'builtin.series' ? 'value' : isPowerSpectrum ? 'Power' : complexXY ? 'Imaginary (Q)' : undefined);
  const seriesLabels = parseSeriesLabels(nodeParameters) ??
    (view === 'builtin.series' ? buildDefaultSeriesLabels(parseSeriesCount(nodeParameters)) : complexXY ? [title] : undefined);
  const windowSize = parseWindowSize(nodeParameters) ??
    (view === 'builtin.dataset' || isPowerSpectrum || panel.bindingId ? -1 : 1024);
  const maxLabels = parsePositiveInteger(entry.nodeParameters, ['max_labels', 'maxLabels']) ?? 100;
  const autoscale =
    parseBooleanValue(readParameterValue(entry.nodeParameters, ['autoscale', 'auto_scale'])) ?? true;
  const xMin = parseOptionalNumber(entry.nodeParameters, ['x_min', 'xmin', 'xMin']);
  const xMax = parseOptionalNumber(entry.nodeParameters, ['x_max', 'xmax', 'xMax']);
  const yMin = parseOptionalNumber(entry.nodeParameters, ['y_min', 'ymin', 'yMin']);
  const yMax = parseOptionalNumber(entry.nodeParameters, ['y_max', 'ymax', 'yMax']);
  const manualXRange = normalizeManualRange(xMin, xMax);
  const manualYRange = normalizeManualRange(yMin, yMax);
  const resolvedPlotStyle = resolveStudioPlotStyle({
    panelOverride: entry.panel.plotStyle,
    studioPalettes: entry.studioPlotPalettes,
  });
  const phosphorTuning: PhosphorSpectrumTuning | undefined = isHistogram ? {
    intensity: style?.intensity ?? parseOptionalNumber(nodeParameters, ['phosphor_intensity', 'histo_scale', 'phosphor_scale']) ?? 1.1,
    decayMs: style?.decayMs ?? parseOptionalNumber(nodeParameters, ['phosphor_decay_ms', 'histo_t0d']) ?? 1024,
    colorMap: style?.colorMap ?? readTextParameterValue(nodeParameters, ['color_map', 'phosphor_color_map']) ?? 'turbo',
  } : undefined;
  const rangeSpec = isWaterfall
    ? {}
    : {
        xRange: isSeries2D || isPowerSpectrum
          ? !isPowerSpectrum && !autoscale && manualXRange
            ? {
                auto: false,
                min: manualXRange.min,
                max: manualXRange.max,
              }
            : { auto: true }
          : {
              auto: false,
              min: 0,
              max: Math.max(0, windowSize - 1),
            },
        yRange: {
          auto: !(!autoscale && manualYRange),
          min: !autoscale && manualYRange ? manualYRange.min : undefined,
          max: !autoscale && manualYRange ? manualYRange.max : undefined,
        },
      };

  const kind = isWaterfall ? 'waterfall' : isHistogram ? 'histogram' : 'timeseries';
  return {
    panelId: entry.panel.id,
    kind,
    view: {
      kind,
      title,
      equalAspect: style?.equalAspect ?? complexXY,
      ...(isWaterfall && style?.colorMap ? { colorMap: style.colorMap } : {}),
      xMode: isSeries2D ? 'xy' : isPowerSpectrum || isWaterfall ? 'frequency' : 'sample-index',
      streaming: true,
      legend: !isWaterfall,
      windowSize,
      xLabel,
      yLabel,
      seriesLabels,
      ...(phosphorTuning ? { phosphor: phosphorTuning } : {}),
      ...rangeSpec,
      plotColors: resolvedPlotStyle.colors,
      colorAssignmentMode: resolvedPlotStyle.assignmentMode,
      maxLabels,
    },
  };
}
