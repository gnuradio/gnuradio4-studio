// SPDX-License-Identifier: MIT
import type { ExtensionManifest, ExtensionModule } from '@gnuradio/studio-sdk';
import { control } from '@gnuradio/studio-sdk/controls';

export const manifest = {
  schemaVersion: 3, studioApi: { major: 1, minMinor: 5 },
  id: 'org.example.channel', version: '1.0.0',
  panels: [{
    id: 'dynamics', title: 'Channel', blockTypes: ['contour::Dynamics<float32>'],
    configVersion: 1, entry: 'channel.mjs',
    bindings: {
      threshold: { kind: 'parameter', access: 'write', self: 'threshold', minimum: -60, maximum: 0, step: 0.1 },
      ratio: { kind: 'parameter', access: 'write', self: 'ratio', minimum: 1, maximum: 20 },
    },
  }],
} satisfies ExtensionManifest;

export const mount: ExtensionModule['mount'] = (root, context) => {
  const threshold = context.bindings.threshold;
  if (threshold?.kind !== 'parameter') throw Error('Missing threshold');
  const release = control(root, threshold, { binding: 'threshold', label: 'Threshold', widget: 'knob' });
  const button = document.createElement('button');
  button.textContent = 'Apply speech preset';
  button.onclick = () => {
    void context.writePatch({ threshold: -24, ratio: 3 }).catch(error => {
      if (!context.signal.aborted) context.report('error', String(error));
    });
  };
  const stop = threshold.observe(state => { button.disabled = !threshold.descriptor.writable || state.stale; });
  root.append(button);
  return {
    update() {},
    destroy() { stop(); release(); button.remove(); },
  };
};
