// SPDX-License-Identifier: MIT
import uPlot from 'uplot';
import { seriesHandle, type SeriesOptions, requireLinearAxes, type UPlotSeriesPlot } from './series.js';
import { createSurface, linkProgram, type Painter, type Renderer } from './surface.js';

export interface ScatterOptions {
  renderer?: Renderer;
  /** #RRGGBB or #RRGGBBAA. Alpha multiplies the color opacity. */
  color?: string;
  size?: number;
  alpha?: number;
}
interface Points {
  xy: Float32Array;
  count: number;
  diameter: number;
  rgba: [number, number, number, number];
}

function pointCanvas(canvas: HTMLCanvasElement): Painter<Points> {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Canvas 2D unavailable');
  return {
    draw({ xy, count, diameter, rgba: [r, g, b, a] }) {
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = `rgba(${r},${g},${b},${a})`;
      for (let i = 0; i < count * 2; i += 2) {
        ctx.beginPath();
        ctx.arc(xy[i] * width, (1 - xy[i + 1]) * height, diameter / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    },
  };
}

function pointGpu(gl: WebGL2RenderingContext): Painter<Points> {
  const program = linkProgram(gl, `
    layout(location = 0) in vec2 xy;
    uniform float diameter;
    void main() {
      gl_Position = vec4(xy * 2.0 - 1.0, 0.0, 1.0);
      gl_PointSize = diameter;
    }`, `
    precision highp float;
    uniform vec4 rgba;
    out vec4 color;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      color = rgba * (1.0 - smoothstep(0.5 - fwidth(d), 0.5, d));
    }`);
  const size = gl.getUniformLocation(program, 'diameter');
  const color = gl.getUniformLocation(program, 'rgba');
  const limit = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];
  const buffer = gl.createBuffer();
  if (!buffer) throw Error('Point buffer unavailable');
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let capacity = 0;
  return {
    draw({ xy, count, diameter, rgba: [r, g, b, a] }) {
      if (diameter > limit) throw RangeError('Point diameter exceeds device limit');
      if (capacity < xy.byteLength) {
        capacity = xy.byteLength;
        gl.bufferData(gl.ARRAY_BUFFER, capacity, gl.DYNAMIC_DRAW);
        if (gl.getError() !== gl.NO_ERROR) throw Error('Point buffer allocation failed');
      }
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!count) return;
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, xy, 0, count * 2);
      gl.uniform1f(size, diameter);
      gl.uniform4f(color, a * r / 255, a * g / 255, a * b / 255, a);
      gl.drawArrays(gl.POINTS, 0, count);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
  };
}

/** Single unordered XY series. Reserves mode, cursor.dataIdx, paths, points, values and stroke. */
// uPlot's faceted mode accepts unordered x/y pairs. Its declaration only
// describes aligned columns, so keep the faceted layout private to this adapter.
export function createScatterPlot(root: HTMLElement, options: SeriesOptions, style: ScatterOptions = {}): UPlotSeriesPlot {
  requireLinearAxes(options);
  if (options.series && options.series.length !== 2) throw RangeError('Expected a single XY trace');
  const hex = style.color ?? '#3b82f6';
  if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) throw Error('Expected a hex point color');
  const rgb = parseInt(hex.slice(1, 7), 16);
  const alpha = (style.alpha ?? .9) * (hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1);
  const rgba: Points['rgba'] = [rgb >> 16, (rgb >> 8) & 255, rgb & 255, Math.min(1, Math.max(0, alpha))];
  const empty: uPlot.AlignedData = [[], []];
  let columns: uPlot.AlignedData = empty;
  let destroyed = false;
  let xy = new Float32Array(0);
  let surface: ReturnType<typeof createSurface<Points>> | undefined;
  function nearest(chart: uPlot) {
    const left = chart.cursor.left ?? -1, top = chart.cursor.top ?? -1;
    if (left < 0 || top < 0) return null;
    const x = chart.posToVal(left, 'x'), y = chart.posToVal(top, 'y');
    const sx = chart.bbox.width / (chart.scales.x.max! - chart.scales.x.min!);
    const sy = chart.bbox.height / (chart.scales.y.max! - chart.scales.y.min!);
    let index: number | null = null, best = Infinity;
    for (let i = 0; i < columns[0].length; i++) {
      const ordinate = columns[1][i];
      if (ordinate == null) continue;
      const dx = (columns[0][i] - x) * sx, dy = (ordinate - y) * sy;
      const distance = dx * dx + dy * dy;
      if (distance < best) { best = distance; index = i; }
    }
    return index;
  }

  function draw(chart: uPlot) {
    if (destroyed) return;
    chart.under.hidden = !chart.series[1].show || !columns[0].length;
    if (chart.under.hidden) return;
    const { x, y } = chart.scales;
    const { width, height } = chart.bbox;
    if (!width || !height) return;
    const ratio = uPlot.pxRatio;
    surface ??= createSurface(chart.under, style.renderer ?? 'auto', pointCanvas, pointGpu);
    surface.resize(width / ratio, height / ratio, ratio);
    const length = columns[0].length;
    if (xy.length < 2 * length) xy = new Float32Array(2 * length);
    let count = 0;
    for (let i = 0; i < length; i++) {
      const v = columns[1][i];
      if (v == null) continue;
      // Subtract in double precision before sending relative coordinates to the GPU.
      const u = (columns[0][i] - x.min!) / (x.max! - x.min!);
      const w = (v - y.min!) / (y.max! - y.min!);
      if (u >= 0 && u <= 1 && w >= 0 && w <= 1) {
        xy[count * 2] = u;
        xy[count * 2 + 1] = w;
        count++;
      }
    }
    surface.paint({ xy, count, diameter: Math.max(2, style.size ?? 4) * ratio, rgba }, length >= 8192);
  }

  function faceted(data: uPlot.AlignedData) {
    columns = data;
    return [null, data] as unknown as uPlot.AlignedData;
  }
  const chart = new uPlot({
    ...options, mode: 2,
    scales: { ...options.scales, x: { time: false, ...options.scales?.x } },
    cursor: { ...options.cursor, dataIdx: nearest },
    series: [{}, {
      ...options.series?.[1], stroke: hex, paths: () => null, points: { show: false },
      values: (_, __, i) => ({ x: i == null ? '' : columns[0][i], y: i == null ? '' : columns[1][i] }),
    }],
    hooks: { ...options.hooks, draw: [...(options.hooks?.draw ?? []), draw] },
  }, faceted(empty), root);
  return seriesHandle(chart, empty, faceted, () => {
    destroyed = true;
    surface?.destroy();
    xy = new Float32Array(0);
  });
}
