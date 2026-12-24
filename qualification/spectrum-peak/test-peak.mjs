// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spectrumPeak } from './dist/peak.mjs';

function frames(data) {
  const json = { kind: 'json', value: {
    payload_format: 'dataset-xy-json-v1', layout: 'pairs_xy', points: data.length, data,
  } };
  const view = new DataView(new ArrayBuffer(44 + data.length * 4));
  view.setUint32(0, 0x53505753, true);
  view.setUint16(4, 1, true);
  view.setUint32(8, data.length, true);
  view.setFloat64(12, 1000, true);
  view.setFloat64(20, 200, true);
  view.setBigUint64(28, 42n, true);
  data.forEach(([, power], i) => view.setFloat32(44 + i * 4, power, true));
  const binary = { kind: 'binary', bytes: view.buffer, reportSequence: sequence => assert.equal(sequence, 42) };
  return [json, binary];
}

for (const [data, frequency] of [
  [[[1000, -12]], 1000],
  [[[900, -30], [1000, -18], [1100, -12]], 1100],
]) {
  test(`finds the same peak in HTTP and WebSocket frames with ${data.length} bins`, () => {
    for (const frame of frames(data)) {
      assert.deepEqual(spectrumPeak(frame), { frequency, power: -12 });
    }
  });
}

test('rejects spectrum frames with inconsistent lengths', () => {
  const [json, binary] = frames([[1000, -12]]);
  assert.throws(() => spectrumPeak({ ...binary, bytes: binary.bytes.slice(0, -1) }), /length mismatch/);
  assert.throws(() => spectrumPeak({ ...json, value: { ...json.value, points: 2 } }), /match data length/);
});
