import { constrain } from '../../coordination';
import { FrequencyView } from '../frequency-view';
import { applyDataUpdateScales, applyExplicitScales, seriesExtent } from './series-extent';
import { useTheme } from '../../../themes/theme-store';
import { canvasUiFont } from '../../../../styles/typography';
import { useContext, useEffect, useMemo, useRef } from 'react';
import type uPlot from 'uplot';
import { createLinePlot, createScatterPlot, createPhosphorPlot, type UPlotSeriesPlot } from '../../../../../sdk/plotting';
import 'uplot/dist/uPlot.min.css';
import type { PlotAdapterProps, PlotAxisMode, PlotTagAnnotation } from '../model/types';
import { buildPlotXAxis, buildPlotYLabel, formatFrequencyTicks } from './plot-axis-format';
import { paperTrace, STUDIO_BUILTIN_PLOT_PALETTES } from '../model/plot-style';
import { buildPlotTagMarkers, type PlotTagMarker } from './timeseries-tag-markers';

import {
  X_SCALE_KEY, Y_SCALE_KEY, type ViewRanges, includesAxis, clamp, deriveWheelZoomRanges,
  deriveDragZoomRanges, hasViewRanges, applyViewRanges, panRangesByPixels, equalUnits, normalizeSeriesData,
  buildSeriesOptions, buildEmptyAlignedData, buildTimeseriesScaleOptions,
  assertTimeseriesAdapterShape, shouldAutoscaleOnDataUpdate,
} from './series-geometry';

function formatTagValue(value: PlotTagAnnotation['value']): string {
  if (value === undefined) {
    return '';
  }
  if (value === null) {
    return 'null';
  }
  return String(value);
}

function formatTagTooltip(tag: PlotTagAnnotation): string {
  const lines = [
    tag.label || tag.key,
    `key: ${tag.key}`,
    ...(tag.offset !== undefined ? [`offset: ${tag.offset}`] : []),
    ...(tag.x !== undefined ? [`x: ${tag.x}`] : []),
    ...(tag.y !== undefined ? [`y: ${tag.y}`] : []),
    ...(tag.value !== undefined ? [`value: ${formatTagValue(tag.value)}`] : []),
    ...Object.entries(tag.metadata ?? {}).map(([key, value]) => `${key}: ${formatTagValue(value)}`),
  ];
  return lines.join('\n');
}

function clearOverlay(overlay: HTMLDivElement): void {
  while (overlay.firstChild) {
    overlay.removeChild(overlay.firstChild);
  }
}

function renderTagOverlay(
  chart: uPlot,
  overlay: HTMLDivElement,
  markers: readonly PlotTagMarker[],
  maxLabels: number,
): void {
  clearOverlay(overlay);
  if (!markers.length) return;
  const bbox = chart.over.getBoundingClientRect();
  const origin = overlay.getBoundingClientRect();
  const plotLeft = bbox.left - origin.left;
  const plotTop = bbox.top - origin.top;
  const plotRight = plotLeft + bbox.width;
  const plotBottom = plotTop + bbox.height;

  markers.forEach((marker, index) => {
    const plotX = chart.valToPos(marker.x, 'x', false);
    if (!Number.isFinite(plotX)) {
      return;
    }
    const xPos = plotLeft + plotX;
    if (xPos < plotLeft || xPos > plotRight) {
      return;
    }

    const labelText = marker.tag.label || marker.tag.key;
    const title = formatTagTooltip(marker.tag);
    if (marker.kind === 'point' && typeof marker.y === 'number') {
      const plotY = chart.valToPos(marker.y, 'y', false);
      if (!Number.isFinite(plotY)) {
        return;
      }
      const yPos = plotTop + plotY;
      if (yPos < plotTop || yPos > plotBottom) {
        return;
      }
      const point = document.createElement('div');
      point.className = 'pointer-events-auto absolute z-10 h-2.5 w-2.5 rounded-full border border-amber-200 bg-amber-400 shadow';
      point.style.left = `${xPos - 5}px`;
      point.style.top = `${yPos - 5}px`;
      point.title = title;
      point.setAttribute('aria-label', title);
      overlay.appendChild(point);

      if (index < maxLabels) {
        const label = document.createElement('div');
        label.className = 'pointer-events-auto absolute z-10 max-w-32 truncate rounded-sm border border-amber-300/60 bg-slate-950/90 px-1 text-xs leading-4 text-amber-100 shadow';
        label.style.left = `${Math.min(plotRight, xPos + 6)}px`;
        label.style.top = `${Math.max(plotTop, yPos - 10)}px`;
        label.title = title;
        label.textContent = labelText;
        overlay.appendChild(label);
      }
      return;
    }

    const line = document.createElement('div');
    line.className = 'pointer-events-auto absolute z-10 w-px bg-amber-300/80';
    line.style.left = `${xPos}px`;
    line.style.top = `${plotTop}px`;
    line.style.height = `${bbox.height}px`;
    line.title = title;
    line.setAttribute('aria-label', title);
    overlay.appendChild(line);

    if (index < maxLabels) {
      const label = document.createElement('div');
      label.className = 'pointer-events-auto absolute top-1 z-10 max-w-32 -translate-x-1/2 truncate rounded-sm border border-amber-300/60 bg-slate-950/90 px-1 text-xs leading-4 text-amber-100 shadow';
      label.style.left = `${xPos}px`;
      label.style.top = `${plotTop + 4}px`;
      label.title = title;
      label.textContent = labelText;
      overlay.appendChild(label);
    }
  });
}

function createZoomSelectionElement(): HTMLDivElement {
  const element = document.createElement('div');
  element.className = 'absolute z-20 border border-cyan-300/90 bg-cyan-400/20 shadow-sm';
  element.style.pointerEvents = 'none';
  element.style.display = 'none';
  return element;
}

function updateZoomSelectionElement(
  element: HTMLDivElement,
  start: { left: number; top: number },
  end: { left: number; top: number },
  mode: PlotAxisMode,
  bounds: { width: number; height: number },
): void {
  const x0 = Math.min(start.left, end.left);
  const x1 = Math.max(start.left, end.left);
  const y0 = Math.min(start.top, end.top);
  const y1 = Math.max(start.top, end.top);
  const left = includesAxis(mode, 'x') ? x0 : 0;
  const top = includesAxis(mode, 'y') ? y0 : 0;
  const width = includesAxis(mode, 'x') ? x1 - x0 : bounds.width;
  const height = includesAxis(mode, 'y') ? y1 - y0 : bounds.height;

  element.style.display = 'block';
  element.style.left = `${left}px`;
  element.style.top = `${top}px`;
  element.style.width = `${Math.max(1, width)}px`;
  element.style.height = `${Math.max(1, height)}px`;
}

export function TimeseriesUplotAdapter({ spec, frame, width, height, axisMode = 'x', viewResetKey = 0 }: PlotAdapterProps) {
  const theme = useTheme();
  const frequency = useContext(FrequencyView);
  const link = useRef(frequency);
  link.current = frequency;
  const marker = useRef<HTMLDivElement>();
  const minWidth = 180;
  const minHeight = 120;
  const canRender = width >= minWidth && height >= minHeight;
  const showLegend = spec.legend ?? true;
  const persistence = spec.kind === 'histogram';
  const equal = spec.equalAspect && frame.meta?.xyRenderMode === 'scatter';
  const tuning = spec.phosphor;
  const legendHeight = !showLegend ? 0 : frame.meta?.xyRenderMode === 'scatter' ? 48 : 26;
  const plotHostRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const plotRef = useRef<UPlotSeriesPlot | null>(null);
  const customViewRangesRef = useRef<ViewRanges>({});
  const axisModeRef = useRef(axisMode);
  const alignedDataRef = useRef<uPlot.AlignedData>(buildEmptyAlignedData(0));
  const tagMarkersRef = useRef<readonly PlotTagMarker[]>([]);
  const maxLabelsRef = useRef(100);
  const { xMode, xLabel, yLabel } = spec;
  const { axisName, axisUnit, signalName, signalUnit } = frame.meta?.axisMetadata ?? {};
  const paletteKey = spec.plotColors?.join(',') ?? '';
  const resolvedPalette = useMemo(() => {
    const colors = paletteKey ? paletteKey.split(',') : [...STUDIO_BUILTIN_PLOT_PALETTES['studio-default']];
    return theme.colorScheme === 'light' && !persistence ? colors.map(paperTrace) : colors;
  }, [paletteKey, theme.colorScheme, persistence]);

  const indexCount = spec.xMode === 'sample-index' ? (spec.windowSize && spec.windowSize > 0
    ? Math.floor(spec.windowSize) : Math.max(0, ...(frame.series ?? []).map(s => s.y.length))) : 0;
  const sampleAxis = useMemo(() => Array.from({ length: indexCount }, (_, i) => i), [indexCount]);
  const normalized = useMemo(
    () => normalizeSeriesData(frame.series, spec.xMode, spec.windowSize, frame.meta?.xyRenderMode ?? 'line', sampleAxis),
    [frame.meta?.xyRenderMode, frame.series, spec.windowSize, spec.xMode, sampleAxis],
  );
  if (import.meta.env.DEV) {
    assertTimeseriesAdapterShape(normalized);
  }
  const seriesLabelSignature = useMemo(() => JSON.stringify(normalized.labels), [normalized.labels]);
  const alignedData = useMemo<uPlot.AlignedData>(
    () => [normalized.x, ...normalized.yBySeries],
    [normalized.x, normalized.yBySeries],
  );
  const seriesOptions = useMemo(
    () =>
      buildSeriesOptions(
        JSON.parse(seriesLabelSignature),
        resolvedPalette,
        frame.meta?.xyRenderMode ?? 'line',
        frame.meta?.xyPointSize,
        frame.meta?.xyPointAlpha,
      ),
    [frame.meta?.xyPointAlpha, frame.meta?.xyPointSize, frame.meta?.xyRenderMode, resolvedPalette, seriesLabelSignature],
  );
  const tagMarkers = useMemo(
    () => buildPlotTagMarkers(frame.meta?.tags, normalized, frame.meta?.xyRenderMode ?? 'line'),
    [frame.meta?.tags, frame.meta?.xyRenderMode, normalized],
  );
  const maxLabels = useMemo(
    () => Math.max(0, Math.floor(spec.maxLabels ?? 100)),
    [spec.maxLabels],
  );
  alignedDataRef.current = alignedData;
  tagMarkersRef.current = tagMarkers;
  maxLabelsRef.current = maxLabels;
  axisModeRef.current = equal ? 'xy' : axisMode;
  const rangeKey = [spec.xRange?.auto, spec.xRange?.min, spec.xRange?.max,
    spec.yRange?.auto, spec.yRange?.min, spec.yRange?.max, equal].join('/');
  const ranges = useRef({ xRange: spec.xRange, yRange: spec.yRange });
  ranges.current = { xRange: spec.xRange, yRange: spec.yRange };

  useEffect(() => {
    const host = plotHostRef.current;
    if (!host) {
      return;
    }

    if (!canRender) {
      plotRef.current?.destroy();
      plotRef.current = null;
      if (overlayRef.current) {
        clearOverlay(overlayRef.current);
      }
      return;
    }

    if (plotRef.current) {
      plotRef.current.destroy();
      plotRef.current = null;
    }

    const overlay = overlayRef.current;
    const hostWidth = Math.max(minWidth, Math.floor(host.clientWidth || 320));
    const hostHeight = Math.max(60, Math.floor(host.clientHeight || 180) - legendHeight);
    const axes = { xMode, xLabel, yLabel };
    const metadata = { axisName, axisUnit, signalName, signalUnit };
    const options: uPlot.Options = {
      padding: [6, 9, 0, 0],
      width: hostWidth,
      height: hostHeight,
      legend: {
        show: showLegend,
      },
      series: [{ label: xMode === 'frequency' ? 'Hz' : xLabel || axisName || 'X' }, ...seriesOptions.slice(1)],
      // uPlot otherwise autoscales Y whenever X changes, even with an
      // authored fixed vertical range. A shared X must respect local Y.
      scales: { ...buildTimeseriesScaleOptions(xMode), y: { auto: xMode !== 'frequency' || ranges.current.yRange?.auto !== false } },
      axes: [
        {
          font: canvasUiFont(), labelFont: canvasUiFont('medium'),
          labelSize: 15, size: 21, gap: 3,
          ...buildPlotXAxis(axes, metadata),
          stroke: theme.tokens['app.textSecondary'],
          grid: {
            stroke: persistence ? '#9bb5d431' : theme.tokens['canvas.grid'],
            width: 1,
          },
        },
        {
          font: canvasUiFont(), labelFont: canvasUiFont('medium'),
          labelSize: 16, size: 44, gap: 3,
          label: buildPlotYLabel(axes, metadata),
          values: (_chart, splits) => formatFrequencyTicks(splits, 1),
          stroke: theme.tokens['app.textSecondary'],
          grid: {
            stroke: persistence ? '#9bb5d431' : theme.tokens['canvas.grid'],
            width: 1,
          },
        },
      ],
      hooks: {
        draw: [chart => {
          if (link.current?.view) {
            chart.over.dataset.xMin = String(chart.scales.x.min);
            chart.over.dataset.xMax = String(chart.scales.x.max);
            chart.over.dataset.yMin = String(chart.scales.y.min);
            chart.over.dataset.yMax = String(chart.scales.y.max);
          }
          if (overlayRef.current) renderTagOverlay(chart, overlayRef.current, tagMarkersRef.current, maxLabelsRef.current);
        }],
      },
      cursor: {
        drag: {
          x: false,
          y: false,
          setScale: false,
          dist: 0,
        },
      },
    };
    // uPlot discriminates its third argument with instanceof HTMLElement.
    // Keep the mount in its JS realm while adopting it into the actual viewport.
    const mount = document.createElement('div');
    host.append(mount);
    const plot = persistence ? createPhosphorPlot(mount, options, {
      palette: tuning?.colorMap === 'viridis' || tuning?.colorMap === 'grayscale' ? tuning.colorMap : 'turbo',
      intensity: tuning?.intensity, decayMs: tuning?.decayMs,
    }) : frame.meta?.xyRenderMode === 'scatter'
      ? createScatterPlot(mount, options, { color: resolvedPalette[0], size: frame.meta.xyPointSize, alpha: frame.meta.xyPointAlpha })
      : createLinePlot(mount, options);
    const chart = plot.chart;
    const line = host.ownerDocument.createElement('div');
    line.className = 'pointer-events-none absolute inset-y-0 z-10 border-l border-amber-300';
    line.hidden = true;
    marker.current = line;
    chart.over.append(line);
    const point = (event: PointerEvent) => {
      if (link.current?.view) link.current.point(chart.posToVal(event.clientX - chart.over.getBoundingClientRect().left, 'x'));
    };
    const clearPoint = () => link.current?.point();
    chart.over.addEventListener('pointermove', point);
    chart.over.addEventListener('pointerleave', clearPoint);
    const legend = chart.root.querySelector<HTMLElement>('.u-legend');
    if (legend) {
      legend.style.height = (legendHeight - 1) + 'px';
      legend.tabIndex = 0;
      legend.setAttribute('aria-label', 'Trace values. Use left and right arrows to inspect samples.');
      let cursor = 0;
      legend.onkeydown = event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        const [x, y] = alignedDataRef.current;
        if (!x.length) return;
        event.preventDefault();
        event.stopPropagation();
        cursor = clamp(cursor + (event.key === 'ArrowLeft' ? -1 : 1), 0, x.length - 1);
        link.current?.point(x[cursor]);
        chart.setCursor({ left: chart.valToPos(x[cursor], 'x'), top: chart.valToPos(y[cursor] ?? 0, 'y') });
      };
    }
    const selectionElement = createZoomSelectionElement();
    chart.over.appendChild(selectionElement);
    const renderCurrentTags = () => {
      if (overlayRef.current) {
        renderTagOverlay(chart, overlayRef.current, tagMarkersRef.current, maxLabelsRef.current);
      }
    };
    const shareX = (ranges: ViewRanges) => {
      if (ranges.x && link.current?.grid) {
        link.current.zoom(ranges.x);
        ranges.x = constrain(ranges.x, link.current.grid);
      }
    };
    const applyCustomView = (deriveRanges: () => ViewRanges) => {
      let ranges = deriveRanges();
      if (equal && ranges.x && ranges.y) {
        ranges = equalUnits(ranges.x, ranges.y, chart.bbox.width, chart.bbox.height);
      }
      shareX(ranges);
      if (hasViewRanges(ranges)) {
        customViewRangesRef.current = {
          ...customViewRangesRef.current,
          ...ranges,
        };
        applyViewRanges(chart, customViewRangesRef.current);
        renderCurrentTags();
      }
    };
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      applyCustomView(() => deriveWheelZoomRanges(chart, event, axisModeRef.current));
    };
    chart.over.addEventListener('wheel', handleWheel, { passive: false });

    type DragGesture =
      | {
          kind: 'zoom';
          start: { left: number; top: number };
          latest: { left: number; top: number };
        }
      | {
          kind: 'pan';
          start: { left: number; top: number };
          ranges: ViewRanges;
          previousCustomView: ViewRanges;
        };
    let dragGesture: DragGesture | null = null;
    const readPlotPosition = (event: MouseEvent) => {
      const rect = chart.over.getBoundingClientRect();
      return {
        left: clamp(event.clientX - rect.left, 0, rect.width),
        top: clamp(event.clientY - rect.top, 0, rect.height),
        width: rect.width,
        height: rect.height,
      };
    };
    const readCurrentRanges = (): ViewRanges => ({
      x:
        Number.isFinite(chart.scales[X_SCALE_KEY]?.min) && Number.isFinite(chart.scales[X_SCALE_KEY]?.max)
          ? { min: chart.scales[X_SCALE_KEY].min!, max: chart.scales[X_SCALE_KEY].max! }
          : undefined,
      y:
        Number.isFinite(chart.scales[Y_SCALE_KEY]?.min) && Number.isFinite(chart.scales[Y_SCALE_KEY]?.max)
          ? { min: chart.scales[Y_SCALE_KEY].min!, max: chart.scales[Y_SCALE_KEY].max! }
          : undefined,
    });
    const applyPan = (
      gesture: Extract<DragGesture, { kind: 'pan' }>,
      position: ReturnType<typeof readPlotPosition>,
    ) => {
      const ranges = panRangesByPixels(
        gesture.ranges,
        position.left - gesture.start.left,
        position.top - gesture.start.top,
        position.width,
        position.height,
        axisModeRef.current,
      );
      shareX(ranges);
      if (!hasViewRanges(ranges)) {
        return;
      }
      customViewRangesRef.current = {
        ...customViewRangesRef.current,
        ...ranges,
      };
      applyViewRanges(chart, customViewRangesRef.current);
      renderCurrentTags();
    };
    const viewport = chart.over.ownerDocument.defaultView ?? window;
    const removeDragListeners = () => {
      viewport.removeEventListener('mousemove', handleMouseMove);
      viewport.removeEventListener('mouseup', finishDrag);
      viewport.removeEventListener('keydown', cancelDrag);
    };
    const clearDrag = () => {
      selectionElement.style.display = 'none';
      chart.over.style.cursor = '';
      dragGesture = null;
      removeDragListeners();
    };
    const handleMouseMove = (event: MouseEvent) => {
      if (!dragGesture) {
        return;
      }
      event.preventDefault();
      const next = readPlotPosition(event);
      if (dragGesture.kind === 'pan') {
        applyPan(dragGesture, next);
      } else {
        dragGesture.latest = { left: next.left, top: next.top };
        updateZoomSelectionElement(selectionElement, dragGesture.start, dragGesture.latest, axisModeRef.current, {
          width: next.width,
          height: next.height,
        });
      }
    };
    const finishDrag = (event: MouseEvent) => {
      if (!dragGesture) {
        return;
      }
      event.preventDefault();
      const next = readPlotPosition(event);
      const gesture = dragGesture;
      if (gesture.kind === 'pan') {
        applyPan(gesture, next);
      } else {
        applyCustomView(() => deriveDragZoomRanges(chart, gesture.start, gesture.latest, axisModeRef.current));
      }
      clearDrag();
    };
    const cancelDrag = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !dragGesture) {
        return;
      }
      event.preventDefault();
      if (dragGesture.kind === 'pan') {
        if (dragGesture.ranges.x && includesAxis(axisModeRef.current, 'x')) link.current?.zoom(dragGesture.ranges.x);
        customViewRangesRef.current = dragGesture.previousCustomView;
        applyViewRanges(chart, dragGesture.ranges);
        renderCurrentTags();
      }
      clearDrag();
    };
    const handleMouseDown = (event: MouseEvent) => {
      const isPan = event.button === 1 || (event.button === 0 && event.shiftKey);
      const isZoom = event.button === 0 && !event.shiftKey;
      if (!isPan && !isZoom) {
        return;
      }
      event.preventDefault();
      const next = readPlotPosition(event);
      if (isPan) {
        dragGesture = {
          kind: 'pan',
          start: { left: next.left, top: next.top },
          ranges: readCurrentRanges(),
          previousCustomView: { ...customViewRangesRef.current },
        };
        chart.over.style.cursor = 'grabbing';
      } else {
        const start = { left: next.left, top: next.top };
        dragGesture = { kind: 'zoom', start, latest: start };
        updateZoomSelectionElement(selectionElement, start, start, axisModeRef.current, {
          width: next.width,
          height: next.height,
        });
      }
      viewport.addEventListener('mousemove', handleMouseMove);
      viewport.addEventListener('mouseup', finishDrag);
      viewport.addEventListener('keydown', cancelDrag);
    };
    const preventMiddleClick = (event: MouseEvent) => {
      if (event.button === 1) {
        event.preventDefault();
      }
    };
    chart.over.addEventListener('mousedown', handleMouseDown);
    chart.over.addEventListener('auxclick', preventMiddleClick);

    chart.root.addEventListener('dblclick', () => {
      link.current?.zoom();
      customViewRangesRef.current = link.current?.view ? { x: link.current.view } : {};
      plot.setData(alignedDataRef.current, true);
      applyDataUpdateScales(chart, alignedDataRef.current, ranges.current);
      applyViewRanges(chart, customViewRangesRef.current);
      if (overlayRef.current) {
        renderTagOverlay(chart, overlayRef.current, tagMarkersRef.current, maxLabelsRef.current);
      }
    });
    applyExplicitScales(chart, ranges.current);
    plotRef.current = plot;

    return () => {
      chart.over.removeEventListener('wheel', handleWheel);
      chart.over.removeEventListener('mousedown', handleMouseDown);
      chart.over.removeEventListener('auxclick', preventMiddleClick);
      removeDragListeners();
      chart.over.removeEventListener('pointermove', point);
      chart.over.removeEventListener('pointerleave', clearPoint);
      marker.current = undefined;
      selectionElement.remove();
      mount.remove();
      plotRef.current?.destroy();
      plotRef.current = null;
      if (overlay) {
        clearOverlay(overlay);
      }
    };
  }, [
    theme,
    canRender,
    frame.meta?.xyRenderMode,
    frame.meta?.xyPointSize,
    frame.meta?.xyPointAlpha,
    resolvedPalette,
    axisName, axisUnit, signalName, signalUnit,
    minHeight,
    minWidth,
    seriesOptions,
    showLegend,
    xLabel, xMode, yLabel,
    rangeKey, legendHeight, persistence, equal, tuning?.colorMap, tuning?.intensity, tuning?.decayMs,
  ]);

  useEffect(() => {
    if (!plotRef.current || !canRender) {
      return;
    }
    const nextWidth = Math.max(minWidth, Math.floor(width));
    const nextHeight = Math.max(60, Math.floor(height) - legendHeight);
    plotRef.current.resize(nextWidth, nextHeight);
    if (hasViewRanges(customViewRangesRef.current)) {
      applyViewRanges(plotRef.current.chart, customViewRangesRef.current);
    }
    if (overlayRef.current) {
      renderTagOverlay(plotRef.current.chart, overlayRef.current, tagMarkersRef.current, maxLabelsRef.current);
    }
  }, [canRender, height, minHeight, minWidth, width, legendHeight]);

  useEffect(() => {
    if (!plotRef.current) {
      return;
    }
    if (alignedData.length !== plotRef.current.chart.series.length) {
      return;
    }
    const shouldAutoscale = shouldAutoscaleOnDataUpdate(
      ranges.current,
      hasViewRanges(customViewRangesRef.current),
    );
    plotRef.current.setData(alignedData, shouldAutoscale);
    if (hasViewRanges(customViewRangesRef.current)) {
      if (link.current?.view && !customViewRangesRef.current.y && ranges.current.yRange?.auto !== false) {
        const y = seriesExtent(alignedData.slice(1));
        if (y) plotRef.current.chart.setScale('y', y);
      }
      applyViewRanges(plotRef.current.chart, customViewRangesRef.current);
    } else if (!shouldAutoscale) {
      applyDataUpdateScales(plotRef.current.chart, alignedData, ranges.current);
    }
    if (overlayRef.current) {
      renderTagOverlay(plotRef.current.chart, overlayRef.current, tagMarkers, maxLabels);
    }
  }, [alignedData, maxLabels, rangeKey, tagMarkers, persistence, tuning?.colorMap, tuning?.intensity, tuning?.decayMs,
    theme, seriesOptions, canRender, showLegend, xLabel, yLabel, xMode, axisName, axisUnit, signalName, signalUnit]);

  useEffect(() => {
    if (!plotRef.current) {
      return;
    }
    customViewRangesRef.current = link.current?.view ? { x: link.current.view } : {};
    plotRef.current.setData(alignedDataRef.current, true);
    applyDataUpdateScales(plotRef.current.chart, alignedDataRef.current, ranges.current);
    if (overlayRef.current) {
      renderTagOverlay(plotRef.current.chart, overlayRef.current, tagMarkersRef.current, maxLabelsRef.current);
    }
  }, [rangeKey, viewResetKey]);

  useEffect(() => {
    const chart = plotRef.current?.chart;
    if (!equal || !chart) return;
    queueMicrotask(() => {
      if (plotRef.current?.chart !== chart) return;
      const { x, y } = chart.scales;
      if (x.min == null || x.max == null || y.min == null || y.max == null) return;
      applyViewRanges(chart, equalUnits({ min: x.min, max: x.max }, { min: y.min, max: y.max },
        chart.bbox.width, chart.bbox.height));
    });
  }, [alignedData, equal, width, height, rangeKey, viewResetKey]);

  const sharedView = frequency?.view;
  const wasLinked = useRef(false);
  useEffect(() => {
    const chart = plotRef.current?.chart;
    if (!chart) return;
    if (sharedView) {
      customViewRangesRef.current.x = sharedView;
      applyViewRanges(chart, customViewRangesRef.current);
    } else if (wasLinked.current) {
      delete customViewRangesRef.current.x;
      applyDataUpdateScales(chart, alignedDataRef.current, ranges.current);
      applyViewRanges(chart, customViewRangesRef.current);
    }
    wasLinked.current = !!sharedView;
  }, [sharedView, theme, canRender, seriesOptions, rangeKey, viewResetKey, showLegend, xLabel, yLabel, axisName, axisUnit, signalName, signalUnit]);

  useEffect(() => {
    if (!marker.current) return;
    const hz = frequency?.cursor;
    const position = sharedView && hz !== undefined ? (hz - sharedView.min) / (sharedView.max - sharedView.min) : -1;
    marker.current.hidden = position < 0 || position > 1;
    marker.current.style.left = position * 100 + '%';
  });

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden bg-slate-950">
      <div ref={plotHostRef} className="h-full min-h-0 w-full" />
      <div ref={overlayRef} className="pointer-events-none absolute inset-0 overflow-hidden" />
    </div>
  );
}
