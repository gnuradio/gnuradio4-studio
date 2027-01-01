// SPDX-License-Identifier: MIT
export type Renderer = 'auto' | 'canvas' | 'webgl2';

export interface Painter<T> {
  draw(frame: T, full: boolean): void;
  dispose?(): void;
}

// Share a small budget even across independently bundled widgets in one window.
// Keep an outstanding slot during context loss until restoration or destruction.
const budgetKey = Symbol.for('gnuradio.plotting.activeContexts');
type PlotDocument = Document & { [budgetKey]?: number };

export function createSurface<T>(
  root: HTMLElement, renderer: Renderer,
  canvasPainter: (canvas: HTMLCanvasElement) => Painter<T>,
  gpuPainter: (gl: WebGL2RenderingContext) => Painter<T>,
) {
  const doc: PlotDocument = root.ownerDocument;
  const fallback = doc.createElement('canvas');
  fallback.dataset.renderer = 'canvas';
  let canvas = fallback;
  let software: Painter<T> | undefined;
  let gpu: Painter<T> | undefined;
  let gl: WebGL2RenderingContext | null = null;
  let frame: T | undefined;
  let disposed = false;
  let unavailable = renderer === 'canvas';
  let visibility: ResizeObserver | undefined;
  let hidden = false;
  let width = root.clientWidth || 300, height = root.clientHeight || 150, ratio = 1;
  root.appendChild(canvas);

  function size(element: HTMLCanvasElement) {
    // Bound backing storage even at extreme device pixel ratios.
    const scale = Math.min(ratio, 8192 / Math.max(width, height), Math.sqrt(16777216 / width / height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    element.style.display = 'block';
    element.style.width = width + 'px';
    element.style.height = height + 'px';
    const changed = element.width !== w || element.height !== h;
    if (element.width !== w) element.width = w;
    if (element.height !== h) element.height = h;
    return changed;
  }
  function swap(next: HTMLCanvasElement) {
    size(next);
    if (canvas !== next) canvas.replaceWith(next);
    canvas = next;
  }
  function release() {
    if (!gl) return;
    const element = gl.canvas as HTMLCanvasElement;
    element.removeEventListener('webglcontextlost', lost);
    element.removeEventListener('webglcontextrestored', restored);
    gpu?.dispose?.();
    gpu = undefined;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    gl = null;
    doc[budgetKey] = Math.max(0, (doc[budgetKey] ?? 1) - 1);
  }
  function lost(event: Event) {
    event.preventDefault();
    gpu = undefined;
    swap(fallback);
    draw(true);
  }
  function restored() {
    if (disposed || !gl) return;
    activate(gl);
    draw(true);
  }
  function activate(context: WebGL2RenderingContext) {
    try {
      gpu = gpuPainter(context);
      swap(context.canvas as HTMLCanvasElement);
      software = undefined;
      fallback.width = 1;
    } catch {
      unavailable = true;
      release();
      swap(fallback);
    }
  }
  function initialize() {
    unavailable = true;
    const element = doc.createElement('canvas');
    element.dataset.renderer = 'webgl2';
    size(element);
    try {
      gl = element.getContext('webgl2', { antialias: false, depth: false, stencil: false });
    } catch { return; }
    if (!gl) return;
    unavailable = false;
    doc[budgetKey] = (doc[budgetKey] ?? 0) + 1;
    element.addEventListener('webglcontextlost', lost);
    element.addEventListener('webglcontextrestored', restored);
    activate(gl);
  }
  function checkVisibility() {
    if (disposed) return;
    const next = doc.hidden || !root.clientWidth || !root.clientHeight;
    if (next === hidden) return;
    hidden = next;
    if (hidden) {
      release();
      swap(fallback);
    } else {
      draw(true);
    }
  }
  function draw(full: boolean) {
    if (frame === undefined || disposed || hidden) return;
    if (visibility && !gl && !unavailable && (doc[budgetKey] ?? 0) < 4) {
      initialize();
      full = true;
    }
    if (gpu) {
      try {
        if (gl?.isContextLost()) return; // The loss event will replay the latest frame.
        if (gl && (gl.drawingBufferWidth !== canvas.width || gl.drawingBufferHeight !== canvas.height)) {
          throw RangeError('WebGL drawing buffer too small');
        }
        gpu.draw(frame, full);
        return;
      } catch {
        // Texture or drawing-buffer limits may differ between devices.
        unavailable = true;
        release();
        swap(fallback);
        full = true;
      }
    }
    software ??= canvasPainter(fallback);
    software.draw(frame, full);
  }
  size(canvas);
  return {
    get renderer() { return gpu ? 'webgl2' as const : 'canvas' as const; },
    paint(next: T, preferGpu: boolean) {
      if (disposed) throw Error('Plot has been destroyed');
      frame = next;
      if (!visibility && !unavailable && (preferGpu || renderer === 'webgl2')) {
        visibility = new ResizeObserver(checkVisibility);
        visibility.observe(root);
        doc.addEventListener('visibilitychange', checkVisibility);
        checkVisibility();
      }
      draw(false);
    },
    resize(w: number, h: number, dpr = 1) {
      if (disposed) throw Error('Plot has been destroyed');
      if (![w, h, dpr].every(value => Number.isFinite(value) && value > 0)) throw RangeError('Invalid plot size');
      if (width === w && height === h && ratio === dpr) return;
      width = w;
      height = h;
      ratio = dpr;
      if (size(canvas)) draw(false);
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      visibility?.disconnect();
      doc.removeEventListener('visibilitychange', checkVisibility);
      release();
      frame = undefined;
      software = undefined;
      canvas.remove();
      canvas.width = 1;
    },
  };
}

export function linkProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram();
  if (!program) throw Error('Could not create WebGL program');
  try {
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind);
      if (!shader) throw Error('Could not allocate shader');
      gl.shaderSource(shader, '#version 300 es\n' + source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program) || 'Shader error');
    gl.useProgram(program);
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }
}
