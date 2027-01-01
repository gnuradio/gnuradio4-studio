import { expect, it, vi } from 'vitest';
import { mountExtension, mockControl } from './mock-bindings.mjs';
import { mockState } from './mock-host.mjs';
import { parseField, engineering } from './plotting/controls';
import { extensionManifest } from './extension-manifest';

it('releases the initial mock subscription if the callback throws', () => {
  const target = mockControl(1);
  expect(() => target.handle.observe(() => { throw Error('author callback'); })).toThrow('author callback');
  expect(target.observers()).toBe(0);
});

it('checks draft precision, engineering notation and units', () => {
  expect(parseField('9007199254740993', 'int')).toEqual('9007199254740993');
  expect(parseField('18446744073709551615', 'uint64')).toEqual('18446744073709551615');
  expect(parseField('1.5k')).toBe(1500);
  expect(engineering(.25, '%')).toBe('0.25 %');
  expect(engineering(1200, 'kHz')).toBe('1,200 kHz');
  expect(engineering(.25, 'st')).toBe('0.25 st');
  expect(engineering(.00002, 'V')).toBe('20 µV');
  for (const input of ['', '-1.4kV', 'Infinity', '2e999']) expect(() => parseField(input)).toThrow();
});

it('exercises acceptance, delayed application, refusal, replacement and cleanup through the packed mock API', async () => {
  const gain = mockControl(1);
  const notify = vi.fn();
  const destroy = vi.fn();
  const host = mountExtension({
    mount(_, { bindings, signal }) {
      if (bindings.gain?.kind !== 'parameter') throw Error('Expected gain.');
      signal.addEventListener('abort', bindings.gain.observe(notify));
      return { update() {}, destroy };
    },
  }, { replaceChildren() {} } as unknown as HTMLElement, { gain: gain.handle });
  await gain.handle.write(2);
  expect(gain.handle.state()).toMatchObject({ requested: 2, accepted: 2, effective: 1, unconfirmed: true });
  gain.apply();
  expect(gain.handle.state().effective).toEqual(2);
  gain.refuseNext('Outside limits');
  await expect(gain.handle.write(3)).rejects.toThrow('Outside limits');
  gain.delay(10);
  const outstanding = gain.handle.write(4);
  gain.disconnect();
  gain.reconnect(5);
  await expect(outstanding).rejects.toMatchObject({ name: 'AbortError' });
  expect(gain.handle.state().effective).toBe(5);
  host.update(mockState({ visible: false }));
  host.destroy();
  host.destroy();
  expect(gain.observers()).toBe(0);
  expect(destroy).toHaveBeenCalledTimes(1);
});

it('rejects ambiguous panels, unknown host versions and executable paths outside the package', () => {
  const view = { id: 'editor', title: 'Tone', configVersion: 1, entry: 'tone.mjs', bindings: {} };
  const manifest = { id: 'org.example.tone', version: '1.0.0', schemaVersion: 3,
    studioApi: { major: 1, minMinor: 4 }, panels: [view] };
  expect(extensionManifest.parse(manifest)).toEqual(manifest);
  for (const invalid of [{ panels: [view, view] }, { panels: [{ ...view, entry: '../x.mjs' }] },
    { studioApi: { major: 2, minMinor: 0 } }, { panels: [{ ...view, eval: 'x' }] }]) {
    expect(() => extensionManifest.parse({ ...manifest, ...invalid })).toThrow();
  }
});
