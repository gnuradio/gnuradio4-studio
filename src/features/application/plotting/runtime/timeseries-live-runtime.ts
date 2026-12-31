import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type HttpTimeSeriesSnapshot,
  parseHttpTimeSeriesSnapshot,
} from '../../../graph-editor/runtime/http-time-series';
import { snapshots } from '../../runtime/snapshot-hub';
import type { JsonDecoder, PlotDataFrame, PlotPanelSpec, PlotRuntimeBinding, PlotSeriesFrame } from '../model/types';
import { createPlotFrameController } from './plot-frame-controller';
import {
  mapSnapshotToVectorPlotSeriesFrames,
  type HttpVectorSnapshot,
  parseHttpDatasetXySnapshot,
  parseHttpVectorSnapshot,
} from './vector-frame';
import {
  createSpectrumAxisCache, mapPowerSpectrumWebSocketFrameToSeriesFrame,
} from './power-spectrum-websocket-runtime';
import { mapWaterfallSnapshotToImage, parseHttpWaterfallSnapshot } from './waterfall-frame';
import { decodeSpectrum, decodeWaterfall } from '../../../../../sdk/plotting/data';
const PLOT_DEBUG_FLAG = '__GR4_STUDIO_PLOT_DEBUG';

type ParsedLivePayload =
  | {
      kind: 'series';
      series: PlotSeriesFrame[];
      axisMetadata?: NonNullable<PlotDataFrame['meta']>['axisMetadata'];
      xyRenderMode?: NonNullable<PlotDataFrame['meta']>['xyRenderMode'];
      xyPointSize?: number;
      xyPointAlpha?: number;
      tags?: NonNullable<PlotDataFrame['meta']>['tags'];
    }
  | {
      kind: 'image';
      image: NonNullable<PlotDataFrame['image']>;
    };

export type BindingFailure = {
  errorKind: 'invalid-binding';
  message: string;
};

export type LiveTransportMode = 'http' | 'websocket' | 'unsupported';

export function deriveBindingFailureMessage(params: {
  status: PlotRuntimeBinding['status'];
  reason?: string;
}): string | null {
  if (params.status === 'invalid') {
    return params.reason ?? 'Binding is invalid for runtime plotting.';
  }
  if (params.reason === 'unsupported-transport') {
    return 'Expected http_snapshot, http_poll or websocket for live plotting.';
  }
  if (params.reason === 'missing-endpoint') {
    return 'Missing endpoint for runtime plotting.';
  }
  return null;
}

export function inactiveExecutionStateMessage(
  executionState?: 'idle' | 'ready' | 'running' | 'stopped' | 'error',
): string {
  if (executionState === 'stopped') {
    return 'Stopped · no measurements';
  }
  if (executionState === 'ready') {
    return 'Ready · waiting for start';
  }
  if (executionState === 'error') {
    return 'Linked session is in an error state. Clear the session error or rerun to resume this plot.';
  }
  return 'Inactive · run to measure';
}

export function resolveLiveTransportMode(binding: PlotRuntimeBinding): LiveTransportMode {
  if (binding.status !== 'configured') {
    return 'unsupported';
  }
  if (binding.transport === 'websocket') {
    return 'websocket';
  }
  if (binding.transport === 'http_snapshot' || binding.transport === 'http_poll') {
    return 'http';
  }
  return 'unsupported';
}

export function deriveWebSocketIngressFps(params: {
  previousArrivalMs: number | null;
  previousFpsHz: number | null;
  nowMs: number;
}): number | null {
  if (params.previousArrivalMs === null) {
    return params.previousFpsHz;
  }
  const elapsedMs = params.nowMs - params.previousArrivalMs;
  if (elapsedMs <= 0) {
    return params.previousFpsHz;
  }
  const instantFps = 1000 / elapsedMs;
  return params.previousFpsHz === null ? instantFps : params.previousFpsHz * 0.75 + instantFps * 0.25;
}

export function deriveBindingFailure(params: {
  status: PlotRuntimeBinding['status'];
  reason?: string;
}): BindingFailure | null {
  const message = deriveBindingFailureMessage(params);
  if (!message) {
    return null;
  }
  return {
    errorKind: 'invalid-binding',
    message,
  };
}

export function mapSnapshotToPlotSeriesFrames(
  snapshot: HttpTimeSeriesSnapshot,
  seriesLabels?: readonly string[],
): PlotSeriesFrame[] {
  return snapshot.seriesByChannel.map((series, index) => ({
    id: `ch${index}`,
    label: seriesLabels?.[index] ?? `ch${index}`,
    y: series,
  }));
}

function mapComplexSnapshotToSplitSeriesFrames(
  realSnapshot: HttpTimeSeriesSnapshot,
  imagSnapshot: HttpTimeSeriesSnapshot,
  seriesLabels?: readonly string[],
): PlotSeriesFrame[] {
  const channelCount = Math.max(realSnapshot.seriesByChannel.length, imagSnapshot.seriesByChannel.length);
  const next: PlotSeriesFrame[] = [];
  for (let index = 0; index < channelCount; index += 1) {
    const baseLabel = seriesLabels?.[index] ?? `ch${index}`;
    const real = realSnapshot.seriesByChannel[index] ?? [];
    const imag = imagSnapshot.seriesByChannel[index] ?? [];
    next.push({
      id: `ch${index}.real`,
      label: `${baseLabel} (real)`,
      y: real,
    });
    next.push({
      id: `ch${index}.imag`,
      label: `${baseLabel} (imag)`,
      y: imag,
    });
  }
  return next;
}

type SeriesShapeAssertionContext = {
  stage: 'payload-parser' | 'frame-ingest' | 'frame-readback' | 'adapter-input';
  expectedSeriesCount?: number;
  sourceChannels?: number;
  samplesPerChannel?: number;
};

export function assertSeriesShape(series: PlotSeriesFrame[], context: SeriesShapeAssertionContext): void {
  if (context.expectedSeriesCount !== undefined && series.length !== context.expectedSeriesCount) {
    throw new Error(
      `Series shape mismatch at ${context.stage}: expected ${context.expectedSeriesCount} series, got ${series.length}. ` +
        `sourceChannels=${context.sourceChannels ?? 'n/a'} samplesPerChannel=${context.samplesPerChannel ?? 'n/a'}`,
    );
  }
  for (const item of series) {
    if (!Array.isArray(item.y) && !(item.y instanceof Float32Array) && !(item.y instanceof Float64Array)) {
      throw new Error(`Series shape mismatch at ${context.stage}: ${item.id} is not numeric series data.`);
    }
  }
}

export function assertImageShape(image: NonNullable<PlotDataFrame['image']>, context: SeriesShapeAssertionContext): void {
  if (context.expectedSeriesCount !== undefined && image.width !== context.expectedSeriesCount) {
    throw new Error(
      `Image shape mismatch at ${context.stage}: expected width ${context.expectedSeriesCount}, got ${image.width}. ` +
        `sourceChannels=${context.sourceChannels ?? 'n/a'} samplesPerChannel=${context.samplesPerChannel ?? 'n/a'}`,
    );
  }
  if (!Number.isFinite(image.width) || !Number.isFinite(image.height)) {
    throw new Error(`Image shape mismatch at ${context.stage}: image dimensions are not finite.`);
  }
  if (image.history) return; // Checked at ingress before consumer coalescing.
  const values = image.values;
  if (values.length !== image.width * image.height) {
    throw new Error(
      `Image shape mismatch at ${context.stage}: values.length=${values.length}, width=${image.width}, height=${image.height}.`,
    );
  }
}

export function identifyPayloadFormat(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') {
    return undefined;
  }
  const record = payload as Record<string, unknown>;
  return typeof record.payload_format === 'string' ? record.payload_format : undefined;
}

function identifyPayloadLayout(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') {
    return undefined;
  }
  const record = payload as Record<string, unknown>;
  return typeof record.layout === 'string' ? record.layout : undefined;
}

export function formatPayloadParseError(params: {
  contract: JsonDecoder;
  reason: string;
  payload: unknown;
}): string {
  const formatToken = identifyPayloadFormat(params.payload);
  const layoutToken = identifyPayloadLayout(params.payload);
  const hints: string[] = [];
  if (formatToken) {
    hints.push(`payload_format=${formatToken}`);
  }
  if (layoutToken) {
    hints.push(`layout=${layoutToken}`);
  }
  const hintText = hints.length > 0 ? ` (${hints.join(', ')})` : '';
  return `Invalid ${params.contract} payload: ${params.reason}${hintText}`;
}

function isPlotDebugEnabled(): boolean {
  if (!import.meta.env.DEV) {
    return false;
  }
  return Boolean((window as unknown as { __GR4_STUDIO_PLOT_DEBUG?: boolean })[PLOT_DEBUG_FLAG]);
}

function tracePlotDiagnostic(event: string, details: Record<string, unknown>): void {
  if (!isPlotDebugEnabled()) {
    return;
  }
  console.debug(`[plot:binding] ${event}`, details);
}

export function parseLiveFrameFromPayload(params: {
  payloadFormat: JsonDecoder;
  seriesLabels?: readonly string[];
  payload: unknown;
}): ParsedLivePayload {
  const mapVectorSnapshot = (snapshot: HttpVectorSnapshot): {
    kind: 'series';
    series: PlotSeriesFrame[];
    axisMetadata?: NonNullable<PlotDataFrame['meta']>['axisMetadata'];
    xyRenderMode?: NonNullable<PlotDataFrame['meta']>['xyRenderMode'];
    xyPointSize?: number;
    xyPointAlpha?: number;
    tags?: NonNullable<PlotDataFrame['meta']>['tags'];
  } => ({
    kind: 'series',
    series: mapSnapshotToVectorPlotSeriesFrames(snapshot, params.seriesLabels?.[0]),
    axisMetadata: {
      axisName: snapshot.axisName,
      axisUnit: snapshot.axisUnit,
      signalName: snapshot.signalName,
      signalUnit: snapshot.signalUnit,
    },
    xyRenderMode: snapshot.renderMode,
    xyPointSize: snapshot.pointSize,
    xyPointAlpha: snapshot.pointAlpha,
    ...(snapshot.tags ? { tags: snapshot.tags } : {}),
  });

  // Contract-first routing:
  // - series-window-json-v1     -> scalar channel parser
  // - series2d-xy-json-v1       -> XY parser
  // - dataset-xy-json-v1        -> DataSet->XY parser
  // - waterfall-spectrum-json-v1 -> matrix waterfall parser
  const payloadFormat = params.payloadFormat;
  try {
    if (payloadFormat === 'dataset-xy-json-v1') {
      return mapVectorSnapshot(parseHttpDatasetXySnapshot(params.payload));
    }
    if (payloadFormat === 'series2d-xy-json-v1') {
      return mapVectorSnapshot(parseHttpVectorSnapshot(params.payload));
    }
    if (payloadFormat === 'waterfall-spectrum-json-v1') {
      const waterfall = parseHttpWaterfallSnapshot(params.payload);
      return {
        kind: 'image',
        image: mapWaterfallSnapshotToImage(waterfall),
      };
    }
    const snapshot = parseHttpTimeSeriesSnapshot(params.payload, 'split');
    if (snapshot.imaginary) {
      const real = snapshot;
      const imag = { ...snapshot, seriesByChannel: snapshot.imaginary };
      const series = mapComplexSnapshotToSplitSeriesFrames(real, imag, params.seriesLabels);
      assertSeriesShape(series, {
        stage: 'payload-parser',
        expectedSeriesCount: real.channelCount * 2,
        sourceChannels: real.channelCount,
        samplesPerChannel: real.samplesPerChannel,
      });
      return {
        kind: 'series',
        series,
        ...(real.tags ? { tags: real.tags } : {}),
      };
    }
    return {
      kind: 'series',
      series: mapSnapshotToPlotSeriesFrames(snapshot, params.seriesLabels),
      ...(snapshot.tags ? { tags: snapshot.tags } : {}),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Malformed payload.';
    throw new Error(formatPayloadParseError({ contract: payloadFormat, reason: message, payload: params.payload }));
  }
}

type UseTimeseriesLiveFrameArgs = {
  spec: PlotPanelSpec;
  binding: PlotRuntimeBinding;
  executionState?: 'idle' | 'ready' | 'running' | 'stopped' | 'error';
  isPaused?: boolean;
};

export function useTimeseriesLiveFrame({ spec, binding, executionState, isPaused = false }: UseTimeseriesLiveFrameArgs): PlotDataFrame {
  const { panelId, kind, view: { windowSize, xMode, seriesLabels } } = spec;
  const labels = useRef(seriesLabels);
  labels.current = seriesLabels;
  const controller = useMemo(() => createPlotFrameController({ kind, view: { kind, windowSize, xMode } }),
    [kind, windowSize, xMode]);
  const [frame, setFrame] = useState(() => controller.getFrame());
  const { source, decoderId, requireText, status, reason } = binding;
  const transport = resolveLiveTransportMode(binding);
  useEffect(() => {
    if (executionState !== 'running' || status !== 'configured' || transport === 'unsupported') {
      controller.reset();
      if (executionState !== 'running') {
        controller.setNoData(inactiveExecutionStateMessage(executionState));
      } else {
        const failure = deriveBindingFailure({ status, reason: status === 'configured' ? 'unsupported-transport' : reason });
        if (failure) controller.setError(failure.message, failure.errorKind);
      }
      setFrame(controller.getFrame());
      return;
    }
    if (!source || isPaused) return;

    let previousArrivalMs: number | null = null;
    let previousFpsHz: number | null = null;
    let previousSequence: number | undefined;
    const publish = () => setFrame(controller.getFrame());
    function fail(error: unknown) {
      tracePlotDiagnostic('payload-rejected', { panelId, reason: String(error) });
      controller.setError(String(error), 'runtime');
      publish();
    }

    const axisFor = createSpectrumAxisCache();
    const release = snapshots.subscribe(source, {
      status(state, message) {
        if (state === 'error') fail(message);
        else if (state !== 'open') {
          controller.setLoading(state === 'retrying' ? 'Reconnecting…' : 'Connecting…');
          publish();
        }
      },
      error: fail,
      async frame(incoming) {
        const { receivedAt, signal } = incoming;
        const liveIngressFpsHz = deriveWebSocketIngressFps({ previousArrivalMs, previousFpsHz, nowMs: receivedAt });
        previousArrivalMs = receivedAt;
        previousFpsHz = liveIngressFpsHz;
        // Coalesce until the next animation callback. Other consumers run independently.
        await new Promise<void>(resolve => {
          const cancel = () => { window.cancelAnimationFrame(handle); resolve(); };
          const handle = window.requestAnimationFrame(() => {
            signal.removeEventListener('abort', cancel);
            resolve();
          });
          signal.addEventListener('abort', cancel, { once: true });
        });
        if (signal.aborted) return;
        let parsed: ParsedLivePayload;
        let timestamp = receivedAt;
        let statusMessage = transport === 'websocket' ? 'WebSocket connected · plot frame' : undefined;
        let sequence: number | undefined;
        if (decoderId === 'waterfall-rows-binary-v1') {
          if (!incoming.waterfall) throw Error('Missing waterfall history.');
          parsed = { kind: 'image', image: incoming.waterfall };
        } else if (decoderId === 'waterfall-spectrum-binary-v1') {
          if (typeof incoming.data === 'string') throw Error('Expected binary waterfall data.');
          parsed = { kind: 'image', image: decodeWaterfall(incoming.data) };
        } else if (decoderId === 'spectrum-binary-v1') {
          if (typeof incoming.data === 'string') throw new Error('Expected binary spectrum data.');
          const spectrum = decodeSpectrum(incoming.data);
          sequence = spectrum.seq;
          timestamp = Math.round(spectrum.timestampSec * 1000);
          statusMessage = `WebSocket connected · seq ${spectrum.seq}`;
          parsed = { kind: 'series', xyRenderMode: 'line',
            series: [mapPowerSpectrumWebSocketFrameToSeriesFrame(spectrum, labels.current?.[0], axisFor(spectrum))] };
        } else {
          if (requireText && typeof incoming.data !== 'string') throw new Error('Expected spectrum JSON text.');
          const payload = incoming.json();
          sequence = (payload as { sequence?: number })?.sequence;
          if (!decoderId) throw Error('Missing plot decoder.');
          parsed = parseLiveFrameFromPayload({
            payload, payloadFormat: decoderId, seriesLabels: labels.current,
          });
        }
        const sequenceDelta = sequence !== undefined && previousSequence !== undefined ? sequence - previousSequence : undefined;
        if (sequence !== undefined) incoming.reportSequence(sequence);
        previousSequence = sequence;
        const meta = { statusMessage, liveIngressFpsHz: liveIngressFpsHz ?? undefined, sequenceDelta,
          receivedAt, received: incoming.received, replacements: incoming.replacements };
        if (parsed.kind === 'image') {
          assertImageShape(parsed.image, { stage: 'frame-ingest' });
          controller.ingestImage(parsed.image, timestamp, meta);
        } else {
          assertSeriesShape(parsed.series, { stage: 'frame-ingest' });
          controller.ingestSeries(parsed.series, timestamp, {
            ...meta, axisMetadata: parsed.axisMetadata, xyRenderMode: parsed.xyRenderMode,
            xyPointSize: parsed.xyPointSize, xyPointAlpha: parsed.xyPointAlpha, tags: parsed.tags,
          });
        }
        publish();
      },
    });
    return () => {
      release();
    };
  }, [controller, decoderId, executionState, isPaused, reason, requireText, source, panelId, status, transport]);
  return frame;
}
