import { expect, it } from 'vitest';
import { paperTrace } from '../model/plot-style';
import { decodeScalar, decodeSpectrum, decodeWaterfall, decodeXY, spectrumAxis } from '../../../../../sdk/plotting/data';
import { buildPlotXAxis } from '../adapters/plot-axis-format';
import { equalUnits } from '../adapters/series-geometry';
import { waterfallScale } from '../adapters/waterfall-geometry';
import { parseHttpWaterfallSnapshot } from './waterfall-frame';
import { WATERFALL_NORMAL_FIXTURE } from './fixtures/waterfall-contract-fixtures';

it('never invents a zero or drops a channel', () => {
  const packet = { payload_format: 'scalar-status-json-v1', channels: 2, has_value: true, units: ['V', 'A'] };
  for (const values of [[null, 'bad'], [7], [NaN, 0], [0, '2'], [1, 2, 3]]) {
    expect(() => decodeScalar({ ...packet, values })).toThrow();
  }
  expect(decodeScalar({ ...packet, values: [0, 3] }).readings[0]).toMatchObject({ value: 0, unit: 'V' });
  expect(decodeScalar({ ...packet, has_value: false }).readings).toEqual([]);
  expect(() => decodeScalar({ ...packet, has_value: false, error: 'Non-finite scalar input on channel 2',
    values: [1, 0] })).toThrow(/channel 2/);
});

it('preserves unordered symbols, ordinary distances and equal pixel scales', () => {
  const symbols = decodeXY({ layout: 'pairs_xy', points: 2, data: [[1, 0], [-1, .2]] });
  expect([...symbols.x]).toEqual([1, -1]);
  const view = { kind: 'timeseries', xMode: 'xy' } as const;
  expect(buildPlotXAxis(view, symbols).label).toBe('X');
  expect(buildPlotXAxis(view, { axisName: 'distance', axisUnit: 'm' }).label).toBe('Distance (m)');
  const { x, y } = equalUnits({ min: -1, max: 1 }, { min: -1, max: 1 }, 300, 600);
  expect(x.max - x.min).toBe((y.max - y.min) / 2);
});

it('checks flags and timestamps, retaining unknown power units and a single RF bin', () => {
  const v = new DataView(new ArrayBuffer(48));
  v.setUint32(0, 0x53505753, true);
  v.setUint16(4, 1, true);
  v.setUint32(8, 1, true);
  v.setFloat64(12, 2800000001, true);
  v.setFloat64(20, 8, true);
  expect(decodeSpectrum(v.buffer).signalUnit).toBeUndefined();
  expect(spectrumAxis(decodeSpectrum(v.buffer))[0]).toBe(2800000001);
  v.setUint16(6, 1, true);
  expect(() => decodeSpectrum(v.buffer)).toThrow(/flags/);
  v.setUint16(6, 0, true);
  v.setFloat64(36, Infinity, true);
  expect(() => decodeSpectrum(v.buffer)).toThrow(/timestamp/);
});

it('decodes the native partial-history vector independently on every join', () => {
  const v = new DataView(new ArrayBuffer(64));
  [0x34574647, 1, 2, 2, 1, 4].forEach((n, i) => v.setUint32(i * 4, n, true));
  v.setFloat64(24, 8, true);
  v.setFloat64(32, 2800000001, true);
  new Float32Array(v.buffer, 40).set([-30, 10, 0, 0, .0625, .25]);
  const image = decodeWaterfall(v.buffer);
  expect(decodeWaterfall(v.buffer).values).toEqual(image.values);
  expect([...image.values]).toEqual([NaN, NaN, .0625, .25]);
  expect([...image.xAxis]).toEqual([2800000001, 2800000003]);
  expect(image.rowSeconds).toBe(.5);
  expect(waterfallScale({ ...image, xAxis: [2, 4, 9] }).label).toBe('Bin');
  expect(() => decodeWaterfall(v.buffer.slice(0, 60))).toThrow();
  v.setFloat64(32, 1e45, true);
  expect(() => decodeWaterfall(v.buffer)).toThrow(/axis/);
  v.setFloat64(32, 0, true);
  v.setUint32(16, 3, true);
  expect(() => decodeWaterfall(v.buffer)).toThrow();
});

it('reuses frozen JSON projections only within the packet and masks declared padding', () => {
  const packet = Object.freeze({ ...WATERFALL_NORMAL_FIXTURE, valid_rows: 1 });
  const first = parseHttpWaterfallSnapshot(packet);
  expect(parseHttpWaterfallSnapshot(packet)).toBe(first);
  expect(first.values[0]).toBeNaN();
  expect(parseHttpWaterfallSnapshot({ ...packet })).not.toBe(first);
  expect(parseHttpWaterfallSnapshot(WATERFALL_NORMAL_FIXTURE).validRows).toBeUndefined();
});

it('retains opacity and keeps dark trace colors on Paper', () => {
  expect(paperTrace('#142d54')).toBe('#142d54');
  expect(paperTrace('#ffffff80')).toBe('#6c6c6c80');
});
