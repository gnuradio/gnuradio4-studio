import { decodeXY } from '../../../../../sdk/plotting/data';
import type { PlotSeriesFrame, PlotXyRenderMode } from '../model/types';
import { parsePlotTags } from '../../../graph-editor/runtime/plot-tags';

export type HttpVectorSnapshot = ReturnType<typeof parseHttpVectorSnapshot>;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseRenderMode(value: unknown): PlotXyRenderMode {
  if (value === undefined) {
    return 'line';
  }
  if (value === 'line' || value === 'scatter') {
    return value;
  }
  throw new Error('Vector snapshot payload render_mode must be "line" or "scatter".');
}

function parseOptionalPositiveNumber(value: unknown, fieldName: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isFiniteNumber(value) || value <= 0) {
    throw new Error(`Vector snapshot payload ${fieldName} must be a positive number when present.`);
  }
  return value;
}

function parseOptionalAlpha(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isFiniteNumber(value) || value < 0 || value > 1) {
    throw new Error('Vector snapshot payload point_alpha must be within [0, 1] when present.');
  }
  return value;
}

export function parseHttpVectorSnapshot(payload: unknown, format?: Parameters<typeof decodeXY>[1]) {
  const columns = decodeXY(payload, format);
  const record = payload as Record<string, unknown>;
  return {
    ...columns,
    renderMode: parseRenderMode(record.render_mode),
    pointSize: parseOptionalPositiveNumber(record.point_size, 'point_size'),
    pointAlpha: parseOptionalAlpha(record.point_alpha),
    tags: parsePlotTags(record),
  };
}

export function parseHttpDatasetXySnapshot(payload: unknown) {
  return parseHttpVectorSnapshot(payload, 'dataset-xy-json-v1');
}

export function mapSnapshotToVectorPlotSeriesFrames(snapshot: HttpVectorSnapshot, seriesLabel?: string): PlotSeriesFrame[] {
  return [{ id: 'vector', label: seriesLabel?.trim() || snapshot.signalName || 'vector', x: snapshot.x, y: snapshot.y }];
}
