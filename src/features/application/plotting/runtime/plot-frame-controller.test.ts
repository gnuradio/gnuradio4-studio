import { describe, expect, it } from 'vitest';
import { createPlotFrameController } from './plot-frame-controller';

describe('plot frame controller', () => {
  it('retains large complete spectra with a -1 window and replaces the previous sweep', () => {
    const controller = createPlotFrameController({
      kind: 'timeseries', view: { kind: 'timeseries', windowSize: -1, xMode: 'frequency' },
    });
    const x = Array.from({ length: 150000 }, (_, i) => 2e9 + i);
    const y = x.map((_, i) => -100 - i / 1000);
    controller.ingestSeries([{ id: 'rf', label: 'Spectrum', x, y }], 0);
    expect(controller.getFrame().series?.[0].x).toEqual(x);
    expect(controller.getFrame().series?.[0].y).toEqual(y);
    controller.ingestSeries([{ id: 'rf', label: 'Spectrum', x: [1, 2], y: [-10, -20] }], 1);
    expect(controller.getFrame().series?.[0].y).toEqual([-10, -20]);
  });

  it('starts as no-data and empty image for waterfall panels', () => {
    const controller = createPlotFrameController({
      kind: 'waterfall',
      view: { kind: 'waterfall', title: 'Waterfall' },
    });

    expect(controller.getFrame()).toEqual({
      kind: 'waterfall',
      series: [],
      meta: {
        state: 'no-data',
        domain: 'frequency',
      },
    });
  });

  it('starts as no-data and empty series for histogram panels', () => {
    const controller = createPlotFrameController({
      kind: 'histogram',
      view: { kind: 'histogram', title: 'History' },
    });

    expect(controller.getFrame()).toEqual({
      kind: 'histogram',
      series: [],
      meta: {
        state: 'no-data',
        domain: 'frequency',
      },
    });
  });

  it('ingests waterfall image frames with bounded shape metadata', () => {
    const controller = createPlotFrameController({
      kind: 'waterfall',
      view: { kind: 'waterfall', title: 'Waterfall' },
    });

    controller.ingestImage(
      {
        width: 2,
        height: 2,
        values: [1, 2, 3, 4],
        xAxis: [100, 200],
        signalName: 'Spectrum',
        signalUnit: 'dB',
        axisName: 'Frequency',
        axisUnit: 'Hz',
      },
      1234,
      {
        statusMessage: 'WebSocket connected · waterfall frame',
        liveIngressFpsHz: 8.5,
      },
    );

    expect(controller.getFrame().kind).toBe('waterfall');
    expect(controller.getFrame().meta?.state).toBe('ready');
    expect(controller.getFrame().meta?.sequence).toBe(1);
    expect(controller.getFrame().meta?.emittedAtMs).toBe(1234);
    expect(controller.getFrame().meta?.statusMessage).toBe('WebSocket connected · waterfall frame');
    expect(controller.getFrame().meta?.liveIngressFpsHz).toBe(8.5);
    expect(controller.getFrame().image).toEqual({
      width: 2,
      height: 2,
      values: [1, 2, 3, 4],
      xAxis: [100, 200],
      signalName: 'Spectrum',
      signalUnit: 'dB',
      axisName: 'Frequency',
      axisUnit: 'Hz',
    });
  });

  it('starts as no-data and empty series', () => {
    const controller = createPlotFrameController({
      kind: 'timeseries',
      view: { kind: 'timeseries', windowSize: 4 },
    });

    expect(controller.getFrame()).toEqual({
      kind: 'timeseries',
      series: [],
      meta: {
        state: 'no-data',
        domain: 'time',
      },
    });
  });

  it('keeps snapshot identity on repeated status', () => {
    const controller = createPlotFrameController({ kind: 'timeseries', view: { kind: 'timeseries' } });
    controller.setLoading('Waiting');
    const first = controller.getFrame();
    controller.setLoading('Waiting');
    expect(controller.getFrame()).toBe(first);
    controller.setNoData();
    expect(controller.getFrame()).not.toBe(first);
  });

  it('carries diagnostic status messages through live updates', () => {
    const controller = createPlotFrameController({
      kind: 'timeseries',
      view: { kind: 'timeseries', windowSize: 8 },
    });

    controller.setLoading('Connecting websocket to ws://127.0.0.1:18080/spectrum…');
    expect(controller.getFrame().meta?.statusMessage).toContain('Connecting websocket');

    controller.ingestSeries([{ id: 'ch0', label: 'ch0', y: [1, 2, 3] }], 1000, {
      statusMessage: 'WebSocket connected · seq 1',
    });

    expect(controller.getFrame().meta?.state).toBe('ready');
    expect(controller.getFrame().meta?.statusMessage).toBe('WebSocket connected · seq 1');
  });

  it('keeps no-data state when ingested series are empty', () => {
    const controller = createPlotFrameController({
      kind: 'timeseries',
      view: { kind: 'timeseries', windowSize: 4 },
    });

    controller.setLoading();
    controller.ingestSeries([{ id: 'ch0', label: 'ch0', y: [] }], 1000);
    expect(controller.getFrame().meta?.state).toBe('no-data');
    expect(controller.getFrame().series).toEqual([{ id: 'ch0', label: 'ch0', y: [] }]);
  });

  it('supports authoritative replacement mode for snapshot-style payloads', () => {
    const controller = createPlotFrameController({
      kind: 'timeseries',
      view: { kind: 'timeseries', windowSize: 8 },
    });

    controller.ingestSeries([{ id: 'ch0', label: 'ch0', y: [1, 2, 3, 4] }], 1000);
    controller.ingestSeries([{ id: 'ch0', label: 'ch0', y: [10, 11, 12, 13] }], 1100);

    expect(controller.getFrame().series).toEqual([
      {
        id: 'ch0',
        label: 'ch0',
        y: [10, 11, 12, 13],
      },
    ]);
    expect(controller.getFrame().meta?.sequence).toBe(2);
    expect(controller.getFrame().meta?.state).toBe('ready');
  });

  it('preserves x arrays and xy render metadata for XY replace snapshots', () => {
    const controller = createPlotFrameController({
      kind: 'timeseries',
      view: { kind: 'timeseries', windowSize: 8, xMode: 'frequency' },
    });

    controller.ingestSeries(
      [{ id: 'vector', label: 'vector', x: [10, 20, 30], y: [1, 2, 3] }],
      1000,
      { xyRenderMode: 'scatter', xyPointSize: 6, xyPointAlpha: 0.5 },
    );

    expect(controller.getFrame().series).toEqual([
      {
        id: 'vector',
        label: 'vector',
        x: [10, 20, 30],
        y: [1, 2, 3],
      },
    ]);
    expect(controller.getFrame().meta?.xyRenderMode).toBe('scatter');
    expect(controller.getFrame().meta?.xyPointSize).toBe(6);
    expect(controller.getFrame().meta?.xyPointAlpha).toBe(0.5);
  });

  it('preserves split complex real/imag series shape across ingest and readback', () => {
    const controller = createPlotFrameController({
      kind: 'timeseries',
      view: { kind: 'timeseries', windowSize: 32 },
    });

    controller.ingestSeries(
      [
        { id: 'ch0.real', label: 'ch0 (real)', y: [1, 2, 3, 4] },
        { id: 'ch0.imag', label: 'ch0 (imag)', y: [5, 6, 7, 8] },
      ],
      1000,
    );
    const frame = controller.getFrame();
    expect(frame.meta?.state).toBe('ready');
    expect(frame.series).toEqual([
      { id: 'ch0.real', label: 'ch0 (real)', y: [1, 2, 3, 4] },
      { id: 'ch0.imag', label: 'ch0 (imag)', y: [5, 6, 7, 8] },
    ]);
  });
});

it('keeps aligned coordinates when trimming and replacing without changing a previous frame', () => {
  const controller = createPlotFrameController({
    kind: 'timeseries', view: { kind: 'timeseries', windowSize: 2 },
  });
  controller.ingestSeries([{ id: 'a', label: 'A', x: [1, 2, 3], y: [4, 5, 6] }], 1);
  const previous = controller.getFrame();
  controller.ingestSeries([{ id: 'a', label: 'A', x: [4], y: [7] }]);
  expect(previous.series?.[0]).toMatchObject({ x: [2, 3], y: [5, 6] });
  expect(controller.getFrame().series?.[0]).toMatchObject({ x: [4], y: [7] });
});
