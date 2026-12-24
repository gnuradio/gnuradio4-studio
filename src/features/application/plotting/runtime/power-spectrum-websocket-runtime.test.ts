import { decodeSpectrum as parsePowerSpectrumWebSocketFrame, spectrumAxis as buildPowerSpectrumFrequencyAxis } from '../../../../../sdk/plotting/data';
import { createSpectrumAxisCache } from "./power-spectrum-websocket-runtime";
import { describe, expect, it } from 'vitest';
import {
  mapPowerSpectrumWebSocketFrameToSeriesFrame,
} from './power-spectrum-websocket-runtime';
import { resolveLiveTransportMode } from './timeseries-live-runtime';

function buildBinaryFrame(params: {
  bins?: number;
  centerHz?: number;
  spanHz?: number;
  seq?: number;
  timestampSec?: number;
  values?: number[];
} = {}): ArrayBuffer {
  const bins = params.bins ?? 3;
  const buffer = new ArrayBuffer(44 + bins * Float32Array.BYTES_PER_ELEMENT);
  const view = new DataView(buffer);
  view.setUint32(0, 0x53505753, true);
  view.setUint16(4, 1, true);
  view.setUint16(6, 0, true);
  view.setUint32(8, bins, true);
  view.setFloat64(12, params.centerHz ?? 1000, true);
  view.setFloat64(20, params.spanHz ?? 10, true);
  view.setBigUint64(28, BigInt(params.seq ?? 7), true);
  view.setFloat64(36, params.timestampSec ?? 1.5, true);
  new Float32Array(buffer, 44, bins).set(params.values ?? Array.from({ length: bins }, (_, index) => index + 1));
  return buffer;
}

describe('power spectrum websocket runtime', () => {
  it('parses valid binary spectrum frames', () => {
    const frame = parsePowerSpectrumWebSocketFrame(
      buildBinaryFrame({
        bins: 4,
        centerHz: 1050,
        spanHz: 200,
        seq: 11,
        timestampSec: 2.75,
        values: [-1, -2, -3, -4],
      }),
    );

    expect(frame).toEqual({
      seq: 11,
      timestampSec: 2.75,
      centerHz: 1050,
      spanHz: 200,
      bins: 4,
      y: new Float32Array([-1, -2, -3, -4]),
    });
  });

  it('builds a centered frequency axis from the binary frame metadata', () => {
    const x = buildPowerSpectrumFrequencyAxis({
      centerHz: 100,
      spanHz: 40,
      bins: 5,
    });

    expect(Array.from(x)).toEqual([80, 90, 100, 110, 120]);
  });

  it('maps a binary frame to a renderable spectrum series', () => {
    const series = mapPowerSpectrumWebSocketFrameToSeriesFrame(
      {
        seq: 1,
        timestampSec: 0.5,
        centerHz: 200,
        spanHz: 20,
        bins: 3,
        y: new Float32Array([-10, -5, 0]),
      },
      'Spectrum',
    );

    expect(series.id).toBe('power-spectrum');
    expect(series.label).toBe('Spectrum');
    expect(Array.from(series.x ?? [])).toEqual([190, 200, 210]);
    expect(Array.from(series.y)).toEqual([-10, -5, 0]);
  });

  it('rejects invalid magic, version, bins, length and span values', () => {
    expect(() =>
      parsePowerSpectrumWebSocketFrame(
        (() => {
          const buffer = buildBinaryFrame();
          new DataView(buffer).setUint32(0, 0x12345678, true);
          return buffer;
        })(),
      ),
    ).toThrow('magic');

    expect(() =>
      parsePowerSpectrumWebSocketFrame(
        (() => {
          const buffer = buildBinaryFrame();
          new DataView(buffer).setUint16(4, 2, true);
          return buffer;
        })(),
      ),
    ).toThrow('version');

    expect(() =>
      parsePowerSpectrumWebSocketFrame(
        (() => {
          const buffer = new ArrayBuffer(44);
          const view = new DataView(buffer);
          view.setUint32(0, 0x53505753, true);
          view.setUint16(4, 1, true);
          view.setUint16(6, 0, true);
          view.setUint32(8, 0, true);
          view.setFloat64(12, 1000, true);
          view.setFloat64(20, 10, true);
          view.setBigUint64(28, 1n, true);
          view.setFloat64(36, 1, true);
          return buffer;
        })(),
      ),
    ).toThrow('bins');

    expect(() =>
      parsePowerSpectrumWebSocketFrame(
        (() => {
          const buffer = buildBinaryFrame({ bins: 2 });
          return buffer.slice(0, 44 + 4);
        })(),
      ),
    ).toThrow('length');

    expect(() =>
      parsePowerSpectrumWebSocketFrame(
        (() => {
          const buffer = buildBinaryFrame({ spanHz: 0 });
          return buffer;
        })(),
      ),
    ).toThrow('span_hz');
  });

  it('selects http and websocket live transport modes explicitly', () => {
    expect(
      resolveLiveTransportMode({
        status: 'configured',
        transport: 'http_poll',
        endpoint: 'http://127.0.0.1:18080/snapshot',
      }),
    ).toBe('http');

    expect(
      resolveLiveTransportMode({
        status: 'configured',
        transport: 'websocket',
        endpoint: 'ws://127.0.0.1:18080/spectrum',
      }),
    ).toBe('websocket');

    expect(
      resolveLiveTransportMode({
        status: 'invalid',
        transport: 'websocket',
        endpoint: 'ws://127.0.0.1:18080/spectrum',
      }),
    ).toBe('unsupported');
  });
});

it('reuses a frequency axis only for identical tuning and bin count', () => {
  const getAxis = createSpectrumAxisCache();
  const frame = { centerHz: 2e9, spanHz: 1, bins: 3, seq: 1, timestampSec: 1, y: new Float32Array(3) };
  const first = getAxis(frame);
  expect(getAxis({ ...frame, seq: 2 })).toBe(first);
  expect(getAxis({ ...frame, centerHz: 1e9 })).not.toBe(first);
  expect(getAxis({ ...frame, bins: 1 })[0]).toBe(2e9);
  expect(Array.from(first)).toEqual([2e9 - 0.5, 2e9, 2e9 + 0.5]);
});
