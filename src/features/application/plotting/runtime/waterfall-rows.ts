import type { PlotImageFrame } from '../model/types';
import { MAX_FRAME_BYTES } from '../../../runtime-session/model/snapshot-limits';

const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

// Fold each message once per execution, BEFORE latest-value coalescing. Rows
// share their received buffer. Eviction retains at most one partial old batch.
export function reduceRows(previous: PlotImageFrame | undefined, data: ArrayBuffer, reconnects = 0): PlotImageFrame {
  const view = new DataView(data);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const u64 = (offset: number) => Number(view.getBigUint64(offset, true));
  if (data.byteLength < 80 || u32(0) !== 0x35574647 || view.getUint16(4, true) !== 1 || u32(76)) {
    throw Error('Invalid waterfall rows header.');
  }
  const flags = view.getUint16(6, true), reset = !!(flags & 4);
  const height = u32(8), width = u32(12), count = u32(16), fft = u32(20);
  const rate = view.getFloat64(24, true), first = view.getFloat64(32, true);
  const minValue = view.getFloat32(40, true), maxValue = view.getFloat32(44, true);
  const epoch = u64(48), end = u64(56), lost = u64(64), averages = u32(72);
  if (flags > 7 || !count || count > height || height > 65536 || !fft || !averages ||
      (width !== fft && width !== Math.max(1, Math.floor(fft / 2))) ||
      80 + width * height * 4 > MAX_FRAME_BYTES || 80 + width * count * 4 !== data.byteLength ||
      ![epoch, end, lost].every(Number.isSafeInteger) || end < count || lost > end - count ||
      ![rate, first, first + rate, minValue, maxValue].every(Number.isFinite) ||
      rate <= 0 || !Number.isFinite(fft / rate * height) || minValue > maxValue) {
    throw Error('Invalid waterfall dimensions, sequence or scale.');
  }
  const old = previous?.history;
  const signalUnit = flags & 1 ? 'dB (relative)' : 'relative power';
  const rowSeconds = fft / rate;
  if (reset ? count !== Math.min(height, end) ||
        (old?.epoch === epoch ? end - count !== old.end + lost : lost !== 0)
      : !old || lost || old.epoch !== epoch || end - count !== old.end || old.averages !== averages ||
        old.fft !== fft || previous?.width !== width || previous.height !== height ||
        previous.rowSeconds !== rowSeconds || previous.xAxis?.[0] !== first || previous.signalUnit !== signalUnit) {
    throw Error('Waterfall discontinuity. Requesting a fresh history.');
  }
  const values = littleEndian ? new Float32Array(data, 80)
    : Float32Array.from({ length: width * count }, (_, i) => view.getFloat32(80 + 4 * i, true));
  if (!values.every(Number.isFinite)) throw Error('Non-finite waterfall value.');
  const rows = !reset && old ? old.rows.slice(Math.max(0, old.rows.length + count - height)) : [];
  for (let i = 0; i < count; i++) rows.push(values.subarray(i * width, (i + 1) * width));
  const xAxis = reset ? Float64Array.from({ length: width }, (_, i) => first + i * (rate / fft)) : previous?.xAxis;
  if (reset && xAxis?.some((value, i) => !Number.isFinite(value) || (i > 0 && value <= xAxis[i - 1]))) {
    throw Error('Unrepresentable frequency axis.');
  }
  return {
    width, height, values, minValue, maxValue, autoscale: !!(flags & 2), rowSeconds,
    validRows: rows.length, timeSpan: height * rowSeconds, axisName: 'Frequency', axisUnit: 'Hz', signalUnit,
    xAxis,
    history: { rows, generation: reset ? {} : old!.generation, end, epoch, fft, averages, reconnects,
      configResets: (old?.configResets ?? 0) + Number(!!old && reset && old.epoch !== epoch),
      lost: (old?.lost ?? 0) + lost },
  };
}
