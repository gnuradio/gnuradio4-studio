// SPDX-License-Identifier: MIT
import { changedRows } from './canvas.js';
import type { Matrix, Range } from './matrix.js';
import { linkProgram, type Painter } from './surface.js';

export interface Raster {
  matrix: Matrix;
  range: Range;
  table: Uint32Array;
  changed: number;
  windowX?: Range;
}

const vertex = `
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const fragment = `
precision highp float;
precision highp int;
uniform ivec2 viewport;
uniform highp sampler2D intensity;
uniform sampler2D palette;
uniform vec2 bounds;
uniform int first;
uniform vec2 windowX;
out vec4 color;
void main() {
  ivec2 size = textureSize(intensity, 0);
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  pixel.y = viewport.y - 1 - pixel.y;
  ivec2 cell = ((pixel * 2 + 1) * size) / (viewport * 2);
  if (windowX.x != 0.0 || windowX.y != 1.0) {
    float x = mix(windowX.x, windowX.y, gl_FragCoord.x / float(viewport.x));
    cell.x = clamp(int(x * float(size.x)), 0, size.x - 1);
  }
  cell.y = (first + cell.y) % size.y;
  float v = texelFetch(intensity, cell, 0).r;
  float unit = bounds.x == bounds.y ? 0.5 : (v - bounds.x) / (bounds.y - bounds.x);
  int i = int(clamp(unit, 0.0, 1.0) * 4095.0 + 0.5);
  color = (isnan(v) || isinf(v)) ? vec4(0.0) : texelFetch(palette, ivec2(i % 256, i / 256), 0);
}`;

export function texturePainter(gl: WebGL2RenderingContext): Painter<Raster> {
  const program = linkProgram(gl, vertex, fragment);
  const viewport = gl.getUniformLocation(program, 'viewport');
  const crop = gl.getUniformLocation(program, 'windowX');
  const first = gl.getUniformLocation(program, 'first');
  const bounds = gl.getUniformLocation(program, 'bounds');
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const target = gl.TEXTURE_2D;
  gl.uniform1i(gl.getUniformLocation(program, 'palette'), 1);
  gl.disable(gl.DITHER);
  function allocate(format: number, width: number, height: number) {
    const texture = gl.createTexture();
    if (!texture) throw Error('Texture allocation failed');
    gl.bindTexture(target, texture);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texStorage2D(target, 1, format, width, height);
    if (gl.getError() !== gl.NO_ERROR) {
      gl.deleteTexture(texture);
      throw Error('Unsupported texture');
    }
    return texture;
  }

  gl.activeTexture(gl.TEXTURE1);
  const palette = allocate(gl.RGBA8, 256, 16);
  let previous: Uint32Array | undefined;
  let data: WebGLTexture | null = null;
  let width = 0, height = 0;
  return {
    draw({ matrix, range, table, changed, windowX }, full) {
      const { columns, rows, values } = matrix;
      if (columns > limit || rows > limit) throw RangeError('Texture exceeds WebGL limits');
      if (table !== previous) {
        gl.activeTexture(gl.TEXTURE1);
        gl.texSubImage2D(target, 0, 0, 0, 256, 16, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(table.buffer));
        previous = table;
      }
      gl.activeTexture(gl.TEXTURE0);
      if (columns !== width || rows !== height) {
        gl.deleteTexture(data);
        data = allocate(gl.R32F, columns, rows);
        width = columns;
        height = rows;
        full = true;
      }
      changedRows(matrix, full ? rows : changed, (start, count) => {
        gl.texSubImage2D(target, 0, 0, start, columns, count, gl.RED, gl.FLOAT, values, start * columns);
      });
      gl.uniform2i(viewport, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.uniform1i(first, matrix.first);
      gl.uniform2f(crop, windowX?.[0] ?? 0, windowX?.[1] ?? 1);
      gl.uniform2f(bounds, range[0], range[1]);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteTexture(data);
      gl.deleteTexture(palette);
      gl.deleteProgram(program);
    },
  };
}
