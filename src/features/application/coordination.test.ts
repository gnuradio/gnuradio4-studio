import { describe, it, expect, vi } from 'vitest';
import { Coordination, frequencyGrid, constrain, type AxisState } from './coordination';
import { duplicateInstrument } from '../workspace/model/placements';
import { canvasRaster } from '../../../sdk/plotting/canvas';
import { Matrix } from '../../../sdk/plotting/matrix';
import { colorTable } from '../../../sdk/plotting/palette';

const grid = frequencyGrid('linear-frequency', 'Hz', [0, 1, 2, 3])!;

describe('presentation-scoped axes', () => {
  it('requires physical units, known coordinates and representable increasing uniform centers', () => {
    expect(grid).toMatchObject({ min: -.5, max: 3.5, count: 4 });
    expect(frequencyGrid('lag', 'Hz', [0, 1, 2, 3])).toBeUndefined();
    for (const unit of [undefined, '', 'kHz', 's', 'Hz ']) {
      expect(frequencyGrid('linear-frequency', unit, [0, 1, 2, 3])).toBeUndefined();
    }
    for (const bins of [[], [0], [0, 1, 1, 3], [0, .99, 2, 3], [NaN, 1], [2, 1], [1, Infinity]]) {
      expect(frequencyGrid('linear-frequency', 'Hz', bins)).toBeUndefined();
    }
    expect(constrain({ min: 3, max: 3.1 }, grid)).toEqual({ min: 2.5, max: 3.5 });
  });

  it('isolates other groups, grids, presentations and executions', () => {
    const links = new Coordination();
    const a = links.axis('A', 'run', grid, vi.fn());
    const observer = vi.fn();
    links.axis('B', 'run', grid, observer);
    links.axis('A', 'new', grid, vi.fn());
    links.axis('A', 'run', { ...grid, count: 8 }, vi.fn());
    new Coordination().axis('A', 'run', grid, vi.fn());
    let state!: AxisState;
    const b = links.axis('A', 'run', grid, next => { state = next; });
    a.point(1.5);
    a.zoom({ min: 0, max: 2 });
    expect(state).toEqual({ view: { min: 0, max: 2 }, peers: 1, cursor: 1 });
    expect(observer).toHaveBeenCalledTimes(1);
    b.point(.2);
    a.point();
    expect(state.cursor).toBe(.2);
    b.leave();
    const next = vi.fn();
    links.axis('A', 'run', grid, next);
    expect(next).toHaveBeenCalledWith({ view: { min: 0, max: 2 }, peers: 1, cursor: undefined });
    b.point(.4);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('leaves independent copies ungrouped', () => {
    const panel = { kind: 'waterfall' as const, id: 'w', nodeId: 'fft', visible: true,
      previewOnCanvas: false, visualizationId: 'builtin.waterfall', linkGroup: 'A' };
    expect(duplicateInstrument(panel, [panel])).not.toHaveProperty('linkGroup');
    expect(panel.linkGroup).toBe('A');
  });
});

describe('selection lifetime', () => {
  it('delivers only distinct gestures to peers, never feedback or stale publications', () => {
    const links = new Coordination();
    const first = vi.fn(), second = vi.fn(() => b.select(0, 0));
    const a = links.selection('A', 'run', 's', 'lab.v1', 4, 3, first);
    const b = links.selection('A', 'run', 's', 'lab.v1', 4, 3, second);
    for (const [x, y] of [[-1, 1], [4, 2], [2, NaN], [2, 3], [2, .5], [3, 2], [3, 2]]) a.select(x, y);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    a.leave();
    a.select(1, 1);
    const late = vi.fn();
    const c = links.selection('A', 'run', 's', 'lab.v1', 4, 3, late);
    expect(late).toHaveBeenCalledWith({ column: 3, row: 2 });
    b.leave();
    c.leave();
    links.selection('A', 'run', 's', 'lab.v1', 4, 3, first);
    expect(first).not.toHaveBeenCalled();
  });

  it('rejects aliases across bindings, semantics, dimensions, groups and executions', () => {
    const links = new Coordination(), receive = vi.fn();
    links.selection('A', 'run', 's', 'lab.v1', 4, 3, vi.fn()).select(2, 1);
    links.selection('B', 'run', 's', 'lab.v1', 4, 3, receive);
    links.selection('A', 'run', 't', 'lab.v1', 4, 3, receive);
    links.selection('A', 'new', 's', 'lab.v1', 4, 3, receive);
    links.selection('A', 'run', 's', 'lab.v2', 4, 3, receive);
    links.selection('A', 'run', 's', 'lab.v1', 3, 4, receive);
    expect(receive).not.toHaveBeenCalled();
    expect(() => links.selection('A', 'run', 's', 'lab.v1', 0, 3, receive)).toThrow();
  });
});

it('samples cropped pixel centers through wrap and restores the full raster without recoloring', () => {
  const data = new Uint8ClampedArray(16);
  const draw = canvasRaster({ width: 2, height: 2, getContext: () => ({
    createImageData: () => ({ width: 2, height: 2, data }), putImageData() {},
  }) } as unknown as HTMLCanvasElement);
  const matrix = new Matrix({ columns: 4, rows: 2, values: [1, 2, 3, 4, 5, 6, 7, 8] }, false);
  const table = colorTable('grayscale');
  const pixels = () => Array.from(data.filter((_, i) => i % 4 === 0));
  draw(matrix, [0, 255], table, 2);
  expect(pixels()).toEqual([2, 4, 6, 8]);
  matrix.append(Float32Array.of(9, 10, 11, 12));
  draw(matrix, [0, 255], table, 1, [.25, .75]);
  expect(pixels()).toEqual([6, 7, 10, 11]);
  draw(matrix, [0, 255], table, 0);
  expect(pixels()).toEqual([6, 8, 10, 12]);
});

it('keeps old handles inert when a callback rejoins the same presentation', () => {
  const links = new Coordination();
  const changed = vi.fn();
  const peer = vi.fn();
  const axis = () => links.axis('A', 'run', grid, changed);
  const member = () => links.selection('B', 'run', 's', 'ofdm.v1', 14, 48, changed);
  links.axis('A', 'run', grid, peer);
  links.selection('B', 'run', 's', 'ofdm.v1', 14, 48, peer);
  const old = axis(), prior = member();
  old.leave();
  prior.leave();
  const current = axis(), live = member();
  peer.mockClear();
  old.point(1);
  prior.select(5, 7);
  old.leave();
  prior.leave();
  expect(peer).not.toHaveBeenCalled();
  current.point(2);
  live.select(5, 7);
  expect(peer).toHaveBeenCalledTimes(2);
});

it('clears the view and cursor after the last frequency participant leaves', () => {
  const links = new Coordination();
  const a = links.axis('A', 'run', grid, vi.fn());
  a.point(1);
  a.zoom({ min: 0, max: 2 });
  a.leave();
  const peer = vi.fn();
  links.axis('A', 'run', grid, peer);
  expect(peer).toHaveBeenCalledWith({ view: grid, cursor: undefined, peers: 0 });
});
