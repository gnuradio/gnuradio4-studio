// SPDX-License-Identifier: MIT
import type { Frame, PanelState, VisualizationModule } from '@gnuradio/studio-visualization-sdk';
import { createWaterfall, type WaterfallFrame } from '@gnuradio/studio-visualization-sdk/waterfall';

// Decode this specific producer in the module, outside the plotting library.
function decode(frame: Frame): WaterfallFrame | undefined {
  if (frame.kind !== 'json') throw Error('Expected JSON');
  const payload = frame.value;
  if (!payload || typeof payload !== 'object' || !('layout' in payload) ||
      payload.layout !== 'waterfall_matrix' || payload.payload_format !== 'waterfall-spectrum-json-v1') {
    throw Error('Invalid waterfall');
  }
  const { rows, columns, data, min_value: low, max_value: high } = payload;
  if (!Array.isArray(data) || rows !== data.length || typeof columns !== 'number' ||
      !Number.isSafeInteger(columns) || columns < 0) throw Error('Invalid waterfall dimensions');
  if (!rows || !columns) return;
  if (typeof low !== 'number' || typeof high !== 'number' ||
      !data.every(row => Array.isArray(row) && row.length === columns)) throw Error('Invalid matrix');
  const values = new Float32Array(rows * columns);
  let index = 0;
  for (const row of data) {
    for (const value of row) {
      if (!Number.isFinite(value)) throw Error('Invalid waterfall sample');
      values[index++] = value;
    }
  }
  const valid = payload.valid_rows ?? rows;
  if (typeof valid !== 'number' || !Number.isSafeInteger(valid) || valid < 0 || valid > rows)
    throw Error('Invalid coverage');
  values.fill(NaN, 0, (rows - valid) * columns);
  return { rows, columns, range: [low, high], values };
}

export const mount: VisualizationModule['mount'] = (root, context, initial) => {
  // A fractional host size can round up to a whole CSS pixel. Keep that
  // rounding inside the panel so it cannot introduce scrollbars on resize.
  const container = root.appendChild(document.createElement('div'));
  container.style.cssText = 'width:100%;height:100%;overflow:hidden';
  const plot = createWaterfall(container, { palette: 'viridis', borrow: true });
  function update({ visible, size }: PanelState) {
    if (visible) plot.resize(size.width, size.height, size.pixelRatio);
  }
  update(initial);
  const release = context.subscribe(frame => {
    if (frame.signal.aborted || context.signal.aborted) return;
    const snapshot = decode(frame);
    if (snapshot) plot.setFrame(snapshot);
  });
  return { update, destroy() { release(); plot.destroy(); container.remove(); } };
};
