// SPDX-License-Identifier: MIT
import type { Frame, VisualizationModule } from '@gnuradio/studio-visualization-sdk';

import { decodeSpectrum, decodeXY, spectrumAxis } from '@gnuradio/studio-visualization-sdk/data';

type Peak = { frequency: number; power: number };

export function spectrumPeak(frame: Frame): Peak | undefined {
  if (frame.kind === 'text') throw Error('Expected spectrum JSON or binary data.');
  const data = frame.kind === 'binary' ? decodeSpectrum(frame.bytes) : decodeXY(frame.value, 'dataset-xy-json-v1');
  const x = 'bins' in data ? spectrumAxis(data) : data.x;
  if ('seq' in data) frame.reportSequence(data.seq);
  else if (data.axisUnit && data.axisUnit !== 'Hz') throw Error('Expected frequency in Hz.');
  let peak: Peak | undefined;
  for (let i = 0; i < x.length; i++) {
    if (!peak || data.y[i] > peak.power) peak = { frequency: x[i], power: data.y[i] };
  }
  return peak;
}

export const mount: VisualizationModule['mount'] = (root, context, initial) => {
  const output = document.createElement('output');
  output.dataset.spectrumPeak = '';
  output.style.display = 'block';
  output.style.padding = '0.75rem';
  root.append(output);
  let peak: Peak | undefined;
  let state = initial;
  const render = () => {
    output.style.color = state.theme.text;
    output.textContent = peak ? `Peak ${peak.frequency.toFixed(1)} Hz · Power ${peak.power.toFixed(1)}`
      : 'Waiting for spectrum data';
  };
  const release = context.subscribe(frame => {
    peak = spectrumPeak(frame);
    render();
  });
  render();
  return {
    update(next) { state = next; render(); },
    destroy() { release(); output.remove(); },
  };
};
