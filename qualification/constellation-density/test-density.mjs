import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { decode } from './dist/density.mjs';

for (const count of [4096, 8192]) test('Golden density frame ' + count, async () => {
  const file = await readFile(new URL('./golden/' + count + '.bin', import.meta.url));
  const bytes = new Uint8Array(file).buffer;
  const frame = decode(bytes);
  assert.equal(frame.populated, 4);
  assert.equal(frame.peak, count / 4);
  assert.equal(frame.total, count);
  assert.equal(frame.sequence, 1);
  for (const x of [16, 48]) for (const y of [16, 48]) {
    assert.equal(frame.view.getUint32(16 + 4 * (y * 64 + x), true), count / 4);
  }
  assert.throws(() => decode(bytes.slice(0, -1)));
  frame.view.setUint32(8, 0, true);
  assert.throws(() => decode(bytes), /count/);
});
