// SPDX-License-Identifier: MIT
import Ajv from 'ajv/dist/2020.js';
import { expect, it } from 'vitest';
import { extensionManifest } from './extension-manifest';
import schema from './panel-manifest.schema.json';

const valid = {
  id: 'org.example.channel', schemaVersion: 3, version: '1.0.0',
  studioApi: { major: 1, minMinor: 5 },
  panels: [{
    id: 'channel', title: 'Channel', entry: 'panel.mjs', configVersion: 1, blockTypes: ['test::Audio<float32>'],
    bindings: {
      gain: { kind: 'parameter', self: 'gain', access: 'write', step: 0.1 },
      signal: { kind: 'measurement', self: true, format: 'series-window-json-v1' },
    },
  }],
};

it('publishes the owned stream version gate and field restrictions to schema tooling', () => {
  const validate = new Ajv({ strict: false }).compile(schema);
  const view = valid.panels[0];
  for (const [input, expected] of [
    [valid, true],
    [{ ...valid, studioApi: { major: 1, minMinor: 4 } }, false],
    [{ ...valid, panels: [{ ...view, blockTypes: undefined }] }, false],
    [{ ...valid, panels: [{ ...view, entry: '../escape.mjs' }] }, false],
    [{ ...valid, panels: [{ ...view, bindings: { constructor: view.bindings.gain } }] }, false],
  ] as const) {
    expect(validate(input)).toBe(expected);
    expect(extensionManifest.safeParse(input).success).toBe(expected);
  }
});
