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

it('version gates role and measurement requirements and validates role membership', () => {
  const validate = new Ajv({ strict: false }).compile(schema);
  const role = { title: 'RF front end', blockTypes: ['example::Radio'], parameters: { trim: 'gain' } };
  const panel = {
    ...valid.panels[0], roles: { front: role },
    bindings: {
      trim: { kind: 'parameter', access: 'write', declaredType: 'float32' },
      level: { kind: 'measurement', format: 'test-v1', sources: [{ blockType: 'example::Meter', settings: { unit: 'V' } }] },
    },
  };
  const current = { ...valid, studioApi: { major: 1, minMinor: 6 }, panels: [panel] };
  for (const check of [validate, (v: unknown) => extensionManifest.safeParse(v).success]) {
    expect(check(current)).toBe(true);
    expect(check({ ...valid, panels: [panel] })).toBe(false);
    expect(check({ ...current, panels: [{ ...panel, roles: {} }] })).toBe(false);
  }
  for (const roles of [{ a: role, b: role }, { a: { ...role, parameters: { absent: 'q' } } },
    { a: { ...role, parameters: { level: 'q' } } }]) {
    expect(extensionManifest.safeParse({ ...current, panels: [{ ...panel, roles }] }).success).toBe(false);
  }
});

it('accepts optional content preferences only in 1.7, with bounded dimensions', () => {
  const sizing = { minWidth: 80, minHeight: 48, preferredWidth: 320, preferredHeight: 200, expandX: true, aspectRatio: 1.6 };
  const input = (patch = {}, minMinor = 7) => ({ ...valid, studioApi: { major: 1, minMinor },
    panels: [{ ...valid.panels[0], sizing: { ...sizing, ...patch } }] });
  for (const check of [new Ajv({ strict: false }).compile(schema), (v: unknown) => extensionManifest.safeParse(v).success]) {
    expect(check(input())).toBe(true);
    expect(check(input({}, 6))).toBe(false);
    for (const patch of [{ minWidth: 0 }, { preferredWidth: 8193 }, { aspectRatio: -1 }, { expandY: 1 }, { extra: true }])
      expect(check(input(patch))).toBe(false);
  }
  expect(extensionManifest.safeParse(input({ preferredHeight: 40 })).success).toBe(false);
});
