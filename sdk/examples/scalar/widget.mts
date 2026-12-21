// SPDX-License-Identifier: MIT
import type { VisualizationModule } from '@gnuradio/studio-visualization-sdk';
import { decodeScalar } from '@gnuradio/studio-visualization-sdk/data';

export const mount: VisualizationModule['mount'] = (root, context, initial) => {
  const output = root.appendChild(document.createElement('output'));
  output.textContent = 'Waiting for channel 1';
  output.style.color = initial.theme.text;
  const unsubscribe = context.subscribe(frame => {
    if (frame.kind !== 'json') throw Error('Expected scalar JSON');
    let snapshot;
    try {
      snapshot = decodeScalar(frame.value);
    } catch (error) {
      output.textContent = 'Unavailable';
      context.report('warning', error instanceof Error ? error.message : String(error));
      return;
    }
    context.report('warning', '');
    const { readings, sequence } = snapshot;
    if (sequence !== undefined) frame.reportSequence(sequence);
    const sample = readings[0];
    output.textContent = sample
      ? [sample.label ?? 'Channel 1', sample.value, sample.unit ?? '(unit unknown)'].join(' ')
      : 'No sample';
  });
  return {
    update(state) { output.style.color = state.theme.text; },
    destroy() { unsubscribe(); output.remove(); },
  };
};
