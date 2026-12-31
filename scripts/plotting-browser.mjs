// Run from the repository root with node scripts/plotting-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { connectBrowser, pause } from './browser-devtools.mjs';

const profile = await mkdtemp(join(tmpdir(), 'plotting-'));
const browser = spawn(process.env.CHROME_PATH ?? 'google-chrome', [
  '--headless=new', '--no-first-run', '--enable-unsafe-swiftshader',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let log = '';
browser.stderr.on('data', chunk => { log = (log + chunk).slice(-1500); });
try {
  const { call, evaluate, browserErrors } = await connectBrowser(browser, profile, () => log);
  await call('Runtime.enable');
  const bundle = await build({
    entryPoints: ['sdk/plotting/index.ts'], bundle: true, globalName: 'plots', write: false,
  });
  await evaluate(bundle.outputFiles[0].text + '\ntrue');
  const widget = await build({
    entryPoints: ['sdk/plotting/waterfall-entry.ts'], bundle: true, globalName: 'widget', write: false, metafile: true,
  });
  assert.ok(!Object.keys(widget.metafile.inputs).some(path => path.includes('node_modules/uplot/')));
  await evaluate(widget.outputFiles[0].text + '\ntrue');
  const result = await evaluate(`(${checkPlots})()`);
  assert.deepEqual(browserErrors, []);
  console.log(result);
} finally {
  browser.kill();
  await pause(400);
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}

async function checkPlots() {
  function check(condition, message) { if (!condition) throw Error(message); }
  const mounts = [];
  const next = () => new Promise(requestAnimationFrame);
  function mount(renderer, sdk = plots) {
    const root = document.body.appendChild(document.createElement('div'));
    const view = sdk.createWaterfall(root, { renderer, palette: 'grayscale', range: [0, 255] });
    view.resize(2, 2, 2);
    view.setFrame({ columns: 2, rows: 2, values: [0, 127, 190, 255] });
    mounts.push(view);
    return { root, view };
  }
  function pixels(root) {
    const input = root.firstChild;
    check(input.width === 4 && input.height === 4, 'DPR');
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(input, 0, 0);
    return Array.from(ctx.getImageData(0, 0, 4, 4).data).filter((_, i) => i % 4 === 0);
  }
  const cpu = mount('canvas');
  const gpu = mount('webgl2');
  check(gpu.view.renderer === 'webgl2', 'WebGL unavailable or shader failed');
  check(pixels(cpu.root).join() === pixels(gpu.root).join(), 'Initial pixels differ');
  for (const { view } of [cpu, gpu]) view.appendRows(Float32Array.of(10, 20));
  check(pixels(cpu.root).join() === pixels(gpu.root).join(), 'Wrapped rows differ');
  check(pixels(cpu.root).join() === '190,190,255,255,190,190,255,255,10,10,20,20,10,10,20,20', 'Row alignment');
  // Non-integral scaling with ties at bin boundaries and a wrapped row.
  for (const { view, root } of [cpu, gpu]) {
    view.resize(5, 3);
    view.setFrame({ columns: 8, rows: 6, values: Float32Array.from({ length: 48 }, (_, i) => 3 * i) });
    view.appendRows(new Float32Array(8).fill(201));
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(root.firstChild, 0, 0);
    const data = ctx.getImageData(0, 0, 5, 3).data;
    const expected = [48,54,60,63,69, 96,102,108,111,117, 201,201,201,201,201];
    check(expected.every((value, i) => data[4 * i] === value), 'Pixel center mapping: ' + view.renderer);
    view.resize(2, 2, 2);
    view.setFrame({ columns: 2, rows: 2, values: [0, 127, 190, 255] });
  }
  const canvas = gpu.root.firstChild;
  const gl = canvas.getContext('webgl2');
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const device = debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
  const loss = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
  const event = name => new Promise(resolve => canvas.addEventListener(name, () => resolve(), { once: true }));
  const lost = event('webglcontextlost');
  loss.loseContext();
  await lost;
  check(gpu.view.renderer === 'canvas', 'Loss fallback');
  const row = Float32Array.of(99, 110);
  gpu.view.appendRows(row);
  row.fill(0);
  for (let i = 0; i < 3; i++) check(mount('webgl2', widget).view.renderer === 'webgl2', 'Early fallback');
  const waiting = mount('webgl2', widget);
  check(waiting.view.renderer === 'canvas', 'Lost context did not hold its slot');
  const restored = event('webglcontextrestored');
  await new Promise(resolve => setTimeout(resolve, 200));
  loss.restoreContext();
  await restored;
  check(gpu.view.renderer === 'webgl2' && pixels(gpu.root).at(-1) === 110, 'Recovery did not replay latest data');
  gpu.root.hidden = true;
  await next();
  await next();
  check(gpu.view.renderer === 'canvas', 'Hidden plot did not release its slot');
  waiting.view.appendRows(Float32Array.of(11, 22));
  check(waiting.view.renderer === 'webgl2' && pixels(waiting.root)[0] === 190, 'Waiting widget failed to promote');
  gpu.root.hidden = false;
  await next();
  await next();
  check(gpu.view.renderer === 'canvas' && pixels(gpu.root).at(-1) === 110, 'Unhide exceeded budget or lost data');
  waiting.view.destroy();
  gpu.view.appendRows(Float32Array.of(33, 44));
  check(gpu.view.renderer === 'webgl2', 'Context slot leaked');
  for (const view of mounts) view.destroy();
  check(!document.querySelector('canvas'), 'Leaked canvas');
  const wide = mount('webgl2');
  const columns = 65536;
  const values = new Float32Array(columns);
  values.fill(255, columns / 2);
  wide.view.setFrame({ columns, rows: 1, values });
  check(pixels(wide.root).slice(0, 4).join() === '0,0,255,255', 'Large FFT fallback');
  wide.view.destroy();
  // Destroy before uPlot's queued draw can observe or retain the submitted arrays.
  for (const create of [plots.createLinePlot, plots.createScatterPlot, plots.createPhosphorPlot]) {
    const host = document.body.appendChild(document.createElement('div'));
    const plot = create(host, { width: 320, height: 200 }, { renderer: 'webgl2' });
    const data = Float32Array.of(0, 1);
    plot.setData([data, data]);
    plot.destroy();
    plot.destroy();
    structuredClone(data, { transfer: [data.buffer] });
    await next();
    check(!host.children.length && plot.chart.data.flat().every(col => col == null || col.length === 0), 'Retained chart data');
  }
  for (let i = 0; i < 4; i++) check(mount('webgl2').view.renderer === 'webgl2', 'Queued draw leaked a slot');
  for (const view of mounts) view.destroy();
  for (const renderer of ['canvas', 'webgl2']) {
    const host = document.body.appendChild(document.createElement('div'));
    const scatter = plots.createScatterPlot(host, { width: 400, height: 300, series: [{}, {}] },
      { renderer, size: 10 });
    const xs = Float64Array.of(2e9 + 1, 2e9, 2e9 + .5);
    const ys = Float32Array.of(1, -1, 0);
    scatter.setData([xs, ys]);
    await Promise.resolve();
    await Promise.resolve();
    const chart = scatter.chart;
    const image = host.querySelector('[data-renderer]');
    check(image?.dataset.renderer === renderer, 'Incorrect scatter renderer');
    function checkPoint(x, y) {
      const ctx = document.createElement('canvas').getContext('2d');
      const left = chart.valToPos(x, 'x'), top = chart.valToPos(y, 'y');
      ctx.drawImage(image, -left + 5, -top + 5);
      check(ctx.getImageData(5, 5, 1, 1).data[3] > 0, 'Point does not match axes');
      chart.setCursor({ left, top });
      check(chart.cursor.idxs[1] === 2, 'Incorrect nearest pair');
    }
    checkPoint(xs[2], 0);
    scatter.setRange('x', [2e9 + .25, 2e9 + .625]);
    await Promise.resolve();
    checkPoint(xs[2], 0);
    await next();
    scatter.destroy();
    check(!host.children.length, 'Scatter cleanup');
  }
  for (const renderer of ['canvas', 'webgl2']) {
    const host = document.body.appendChild(document.createElement('div'));
    const view = plots.createPhosphorPlot(host, { width: 480, height: 320, series: [{}, { stroke: 'white' }],
      scales: { x: { range: [10, 20] }, y: { range: [-100, 0] } } }, { renderer, palette: 'grayscale' });
    const x = Float64Array.of(10, 12, 20);
    view.setData([x, [-90, -10, -50]], true, 10);
    await Promise.resolve();
    await Promise.resolve();
    const image = host.querySelector('[data-renderer]');
    check(image?.dataset.renderer === renderer, 'Incorrect persistence renderer');
    const ctx = document.createElement('canvas').getContext('2d');
    function brightness() {
      ctx.drawImage(image, -Math.floor(view.chart.valToPos(12, 'x')), -Math.floor(view.chart.valToPos(-10, 'y')));
      return ctx.getImageData(0, 0, 1, 1).data[0];
    }
    const initial = brightness();
    check(initial > 120, 'Persistence misaligned: ' + initial);
    view.setData([x, [-90, -70, -50]], true, 500);
    await Promise.resolve();
    const after = brightness();
    check(after < initial && after > 5, 'Persistence decay: ' + after);
    view.resize(520, 350);
    await next();
    view.destroy();
    check(!host.children.length, 'Phosphor cleanup');
  }
  return device + ' — Canvas/WebGL parity, wrap, DPR, loss, recovery, budget, phosphor and scatter alignment passed';
}
