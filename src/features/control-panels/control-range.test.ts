import { expect, it } from 'vitest';
import { controlRange, widgetRange } from './control-range';
import { installPanelExtensions } from '../workspace/model/panel-extensions';

const gain = { name: 'gain', label: 'Gain', mutable: true, readOnly: false, valueKind: 'scalar' as const,
  valueType: 'float', declaredType: 'float32', minimum: -60, maximum: 12, unit: 'dB' };

it('intersects presentation limits, keeps units and leaves unknown bounds absent', () => {
  expect(controlRange(gain, { minimum: -100, maximum: 100, unit: 'V' })).toMatchObject({
    minimum: -60, maximum: 12, unit: 'dB',
  });
  expect(widgetRange('amp', gain, { min: -20, max: 100 })).toMatchObject({ min: -20, max: 12 });
  expect(widgetRange('amp', gain, { min: 20 }).bounded).toBe(false);
  expect(widgetRange('amp', { ...gain, minimumExcluded: true }).bounded).toBe(false);
  expect(widgetRange()).toEqual({ min: undefined, max: undefined, bounded: false, step: 'any' });
  expect(widgetRange('eq', { ...gain, minimum: Math.fround(.2) }).min).toBe(.2);
});

it('uses a unique matching editor increment without importing extension bounds or guessing on conflict', () => {
  const editor = (step: number) => ({ key: String(step), sha256: '', url: '', id: 'test', title: 'Test',
    entry: 'test.mjs', configVersion: 1, blockTypes: ['radio::Amp'], bindings: {
      level: { kind: 'parameter' as const, self: 'gain', access: 'write' as const, unit: 'dB', minimum: 0, step },
    } });
  try {
    installPanelExtensions([editor(.1)]);
    expect(widgetRange('radio::Amp', gain)).toMatchObject({ min: -60, step: .1 });
    expect(widgetRange('other::Amp', gain).step).toBe('any');
    installPanelExtensions([editor(.1), editor(.01)]);
    expect(widgetRange('radio::Amp', gain).step).toBe('any');
  } finally { installPanelExtensions([]); }
});
