// SPDX-License-Identifier: MIT
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('pins exact module bytes and leaves existing approvals intact on rejection', () => {
  const build = spawnSync(process.execPath, ['scripts/pack-validation.mjs'], { encoding: 'utf8' });
  expect(build.status, build.stderr).toBe(0);
  const root = mkdtempSync(join(tmpdir(), 'studio-approval-'));
  try {
    const manifest = JSON.parse(readFileSync('sdk/examples/manifest.json', 'utf8'));
    const folder = join(root, manifest.id, manifest.version);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, 'manifest.json');
    const entry = manifest.visualizations[0].entry;
    const source = 'export function mount() {}\n';
    writeFileSync(file, JSON.stringify(manifest));
    writeFileSync(join(folder, entry), source);
    const index = join(root, 'index.json');
    const other = { id: 'org.example.declarative', version: '1.0.0' };
    writeFileSync(index, JSON.stringify({ schemaVersion: 1, enabled: [other] }));
    const approve = () => spawnSync(process.execPath, ['sdk/approve.mjs', root, manifest.id, manifest.version], { encoding: 'utf8' });
    const check = () => spawnSync(process.execPath, ['sdk/approve.mjs', '--check', root, manifest.id, manifest.version], { encoding: 'utf8' });
    expect(check().status).toBe(0);
    expect(JSON.parse(readFileSync(index, 'utf8')).enabled).toEqual([other]);
    const scalar = { ...manifest.bindings[0], blockType: 'gr::studio::StudioScalarSink<float32>',
      contracts: [{ transport: 'websocket', payloadFormat: 'scalar-status-json-v1', wire: 'binary' }] };
    writeFileSync(file, JSON.stringify({ ...manifest, bindings: [scalar] }));
    expect(check().stderr).toContain('websocket / json / scalar-status-json-v1');
    expect(approve().status).not.toBe(0);
    writeFileSync(file, JSON.stringify(manifest));
    const ambiguous = JSON.stringify({ schemaVersion: 1, enabled: [other, { ...other, version: '2.0.0' }] });
    writeFileSync(index, ambiguous);
    expect(approve().stderr).toContain('Ambiguous enabled extension');
    expect(readFileSync(index, 'utf8')).toBe(ambiguous);
    writeFileSync(index, JSON.stringify({ schemaVersion: 1, enabled: [other] }));
    expect(approve().status).toBe(0);
    const approved = readFileSync(index, 'utf8');
    const { enabled } = JSON.parse(approved);
    expect(enabled[0]).toEqual(other);
    expect(enabled[1].approvedFiles[entry]).toBe(createHash('sha256').update(source).digest('hex'));

    writeFileSync(join(folder, entry), Buffer.alloc(4 * 1024 * 1024 + 1));
    expect(approve().stderr).toContain('oversized file');
    writeFileSync(file, JSON.stringify({ ...manifest, id: other.id }));
    expect(approve().stderr).toContain('Invalid executable manifest');
    expect(readFileSync(index, 'utf8')).toBe(approved);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
