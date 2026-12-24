// SPDX-License-Identifier: MIT
import type { VisualizationModule } from '@gnuradio/studio-visualization-sdk';
import { decodeXY } from '@gnuradio/studio-visualization-sdk/data';
import { createScatterPlot } from '@gnuradio/studio-visualization-sdk/plotting';
// @ts-expect-error Loaded as a string by esbuild's CSS text loader.
import css from 'uplot/dist/uPlot.min.css';

export const mount: VisualizationModule['mount'] = (root, context, initial) => {
  // Studio may reuse root. Own a removable host, including its stylesheet.
  const host = root.appendChild(document.createElement('div'));
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.appendChild(document.createElement('style')).textContent = css;
  const box = shadow.appendChild(document.createElement('div'));
  let state = initial;
  const stroke = () => state.theme.text;
  const side = () => Math.max(1, Math.min(state.size.width, state.size.height));
  const plot = createScatterPlot(box, {
    width: side(), height: side(), padding: [12, 12, 0, 0], legend: { show: false },
    axes: [{ label: 'I', size: 38, stroke }, { label: 'Q', size: 38, stroke }],
    scales: { x: { range: [-2, 2] }, y: { range: [-2, 2] } },
  }, { color: initial.config.values.warm ? '#dc7124' : '#168dbc' });
  const release = context.subscribe(frame => {
    if (frame.kind !== 'json') throw Error('Expected XY JSON');
    const { x, y } = decodeXY(frame.value);
    plot.setData([x, y]);
  });
  return {
    update(next) {
      const themeChanged = next.theme.id !== state.theme.id;
      state = next;
      if (next.visible) plot.resize(side(), side());
      if (themeChanged) plot.chart.redraw();
    },
    destroy() { release(); plot.destroy(); host.remove(); },
  };
};
