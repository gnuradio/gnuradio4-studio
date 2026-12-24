// SPDX-License-Identifier: MIT
import { mockState, mountMock } from '@gnuradio/studio-visualization-sdk/mock-host';
import * as scalar from './scalar/widget.mjs';

const output = { textContent: '', style: {}, remove() {} };
Object.assign(globalThis, { document: { createElement: () => output } });
let removed = false;
const root = { appendChild: () => output, replaceChildren() { removed = true; } } as unknown as HTMLElement;
const reports: string[] = [];
const panel = mountMock(scalar, root, { report: (_, message) => reports.push(message) }, mockState());
const value = { payload_format: 'scalar-status-json-v1', channels: 1, has_value: true, units: ['A'], values: [0] };
for (const invalid of [
  { ...value, has_value: false, error: 'Non-finite scalar input on channel 1' },
  { ...value, values: [null] },
]) {
  await panel.publishOrThrow({ kind: 'json', value: invalid });
  if (output.textContent !== 'Unavailable' || !reports.at(-1) || removed) throw Error('Expected a warning');
  await panel.publishOrThrow({ kind: 'json', value });
  if (String(output.textContent) !== 'Channel 1 0 A' || reports.at(-1) !== '') throw Error('Expected recovery at zero');
}
panel.destroy();
if (!removed) throw Error('Expected cleanup');
