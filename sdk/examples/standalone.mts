// SPDX-License-Identifier: MIT
import { createLinePlot, createWaterfall } from '@gnuradio/studio-visualization-sdk/plotting';
import 'uplot/dist/uPlot.min.css';

// No host or runtime is required. Replace the local oscillator with application data.
const root = document.querySelector('main')!;
const raster = document.createElement('div');
const history = createWaterfall(raster, { range: [-120, 0], palette: 'turbo' });
const columns = 1024, rows = 256;
const frequencies = Float64Array.from({ length: columns }, (_, i) => 100e6 + i * 100);
const trace = createLinePlot(root, {
  width: 640, height: 240, series: [{}, { label: 'Power (dB)', stroke: '#1366a3' }],
  // Bin centers sit half a bin inside the edges of the raster.
  scales: { x: { range: [frequencies[0] - 50, frequencies[columns - 1] + 50] }, y: { range: [-120, 0] } },
  axes: [{ label: 'Frequency (Hz)' }, {}],
  cursor: { drag: { setScale: false } },
  hooks: { setSize: [chart => {
    raster.style.marginLeft = chart.bbox.left / devicePixelRatio + 'px';
    history.resize(chart.bbox.width / devicePixelRatio, 260, devicePixelRatio);
  }] },
});
root.appendChild(raster);
history.setFrame({ columns, rows, frequencies, values: new Float32Array(columns * rows).fill(-120) });
let frame = 0;
let width = 0, ratio = 0;
function draw(time: number) {
  const nextWidth = Math.max(200, root.clientWidth);
  if (width !== nextWidth || ratio !== devicePixelRatio) {
    width = nextWidth;
    ratio = devicePixelRatio;
    trace.resize(width, 240);
  }
  const center = 512 + Math.sin(time / 900) * 350;
  const power = Float32Array.from(frequencies, (_, i) =>
    -105 + 86 * Math.exp(-((i - center) ** 2) / 200) + 5 * Math.sin(i + time / 100));
  trace.setData([frequencies, power]);
  history.appendRows(power);
  frame = requestAnimationFrame(draw);
}
frame = requestAnimationFrame(draw);
window.addEventListener('pagehide', () => {
  cancelAnimationFrame(frame);
  trace.destroy();
  history.destroy();
}, { once: true });
