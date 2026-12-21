// SPDX-License-Identifier: MIT
// Wire readers for the MIT Studio blocks. No browser, uPlot or host dependencies.
const little = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function finite(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error(name + ' must be finite.');
  return value;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected a snapshot object.');
  if ('error' in value && typeof value.error === 'string') throw Error(value.error);
  return value as Record<string, unknown>;
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

export function decodeScalar(value: unknown) {
  const { payload_format, channels, has_value, values, labels, units, sequence } = record(value);
  if (payload_format !== 'scalar-status-json-v1' || typeof has_value !== 'boolean' ||
      typeof channels !== 'number' || !Number.isInteger(channels) || channels < 1 || channels > 4096)
    throw Error('Expected scalar-status-json-v1 with 1–4096 channels and has_value.');
  if (has_value && (!Array.isArray(values) || values.length !== channels))
    throw Error('Expected one value per scalar channel.');
  const readings = has_value ? Array.from({ length: channels }, (_, i) => ({
    value: finite((values as unknown[])[i], 'Scalar channel ' + (i + 1)),
    label: Array.isArray(labels) ? text(labels[i]) : undefined,
    unit: Array.isArray(units) ? text(units[i]) : undefined,
  })) : [];
  return { readings, sequence: typeof sequence === 'number' && Number.isSafeInteger(sequence) ? sequence : undefined };
}

/** Preserves pair order. Missing unit fields mean unknown, including on dimensionless plots. */
export function decodeXY(value: unknown, format: 'series2d-xy-json-v1' | 'dataset-xy-json-v1' = 'series2d-xy-json-v1') {
  const p = record(value);
  if (p.payload_format !== format && !(format === 'series2d-xy-json-v1' && p.payload_format === undefined))
    throw Error('Expected ' + format + '.');
  if (p.layout !== 'pairs_xy' || !Array.isArray(p.data)) throw Error('Expected pairs_xy data array.');
  if (typeof p.points !== 'number' || !Number.isSafeInteger(p.points) || p.points < 0)
    throw Error('Vector snapshot payload points must be a non-negative integer.');
  if (p.points !== p.data.length) throw Error('Vector snapshot payload points must match data length.');
  const x = new Float64Array(p.points), y = new Float64Array(p.points);
  for (let i = 0; i < p.points; i++) {
    const pair = p.data[i];
    if (!Array.isArray(pair) || pair.length !== 2 || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1]))
      throw Error('Expected numeric [x, y] pairs at index ' + i);
    [x[i], y[i]] = pair;
  }
  return { x, y, axisName: text(p.axis_name), axisUnit: text(p.axis_unit),
    signalName: text(p.signal_name), signalUnit: text(p.signal_unit) };
}

function samples(view: DataView, offset: number, count: number) {
  const values = little ? new Float32Array(view.buffer, offset, count) : new Float32Array(count);
  for (let i = 0; i < count; i++) {
    if (!little) values[i] = view.getFloat32(offset + i * 4, true);
    if (!Number.isFinite(values[i])) throw Error('Non-finite sample at index ' + i);
  }
  return values;
}

/** WebSocket v1. y borrows the input on little-endian machines. Power units are absent on this wire. */
export function decodeSpectrum(bytes: ArrayBuffer) {
  const v = new DataView(bytes);
  if (v.byteLength < 44) throw Error('Truncated spectrum header.');
  if (v.getUint32(0, true) !== 0x53505753) throw Error('Spectrum magic mismatch.');
  if (v.getUint16(4, true) !== 1) throw Error('Spectrum version must be 1.');
  if (v.getUint16(6, true)) throw Error('Unsupported spectrum flags.');
  const bins = v.getUint32(8, true);
  if (!bins) throw Error('Spectrum bins must be positive.');
  if (v.byteLength !== 44 + bins * 4) throw Error('Spectrum length mismatch.');
  const centerHz = finite(v.getFloat64(12, true), 'center_hz');
  const spanHz = finite(v.getFloat64(20, true), 'span_hz');
  const seq = Number(v.getBigUint64(28, true));
  const timestampSec = finite(v.getFloat64(36, true), 'timestamp_sec');
  if (spanHz <= 0) throw Error('Spectrum span_hz must be positive.');
  if (!Number.isSafeInteger(seq)) throw Error('Unsafe spectrum sequence.');
  return { bins, centerHz, spanHz, seq, timestampSec, y: samples(v, 44, bins), signalUnit: undefined };
}

export function spectrumAxis({ bins, centerHz, spanHz }: Pick<ReturnType<typeof decodeSpectrum>, 'bins' | 'centerHz' | 'spanHz'>) {
  const x = new Float64Array(bins);
  const step = spanHz / Math.max(1, bins - 1);
  for (let i = 0; i < bins; i++) {
    x[i] = centerHz + (i - (bins - 1) / 2) * step;
    if (!Number.isFinite(x[i]) || (i && x[i] <= x[i - 1])) throw Error('Unrepresentable frequency axis.');
  }
  return x;
}

/** Complete waterfall-spectrum-binary-v1. Full histories borrow bytes. Mask padding in a private copy. */
export function decodeWaterfall(bytes: ArrayBuffer) {
  const v = new DataView(bytes);
  if (v.byteLength < 48 || v.getUint32(0, true) !== 0x34574647 || v.getUint16(4, true) !== 1)
    throw Error('Expected waterfall-spectrum-binary-v1 header.');
  const flags = v.getUint16(6, true);
  const rows = v.getUint32(8, true), columns = v.getUint32(12, true);
  const validRows = v.getUint32(16, true), fft = v.getUint32(20, true);
  const rate = finite(v.getFloat64(24, true), 'sample rate');
  const first = finite(v.getFloat64(32, true), 'first bin');
  const minValue = finite(v.getFloat32(40, true), 'minimum');
  const maxValue = finite(v.getFloat32(44, true), 'maximum');
  if (flags > 3 || !rows || !columns || validRows > rows || rate <= 0 || maxValue < minValue ||
      (fft !== columns && Math.floor(fft / 2) !== columns) || 48 + rows * columns * 4 !== v.byteLength)
    throw Error('Invalid waterfall flags, range, dimensions or length.');
  const raw = samples(v, 48, rows * columns);
  const values = validRows === rows ? raw : raw.slice();
  values.fill(NaN, 0, (rows - validRows) * columns);
  const xAxis = Float64Array.from({ length: columns }, (_, i) => first + i * (rate / fft));
  for (let i = 0; i < columns; i++) {
    if (!Number.isFinite(xAxis[i]) || (i && xAxis[i] <= xAxis[i - 1])) throw Error('Unrepresentable frequency axis.');
  }
  if (!Number.isFinite(rows * fft / rate)) throw Error('Unrepresentable waterfall time span.');
  return { width: columns, height: rows, values, xAxis, validRows, minValue, maxValue,
    timeSpan: rows * fft / rate, rowSeconds: fft / rate, autoscale: Boolean(flags & 2),
    signalUnit: flags & 1 ? 'dB' : 'power', axisUnit: 'Hz', axisName: 'Frequency' };
}
