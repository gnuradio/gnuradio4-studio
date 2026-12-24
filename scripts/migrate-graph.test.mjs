import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { afterAll, expect, it } from 'vitest';

const folder = mkdtempSync(join(tmpdir(), 'studio-migration-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const cli = join(folder, 'migrate.cjs');
buildSync({ entryPoints: ['scripts/migrate-graph.ts'], bundle: true, platform: 'node', outfile: cli });
const input = join(folder, 'input.gr4s');
const output = join(folder, 'output.gr4s');
const run = (path = output) => execFileSync(process.execPath, [cli, input, path], { stdio: 'pipe' });

it('reconstructs the saved spectrum and phosphor associations and producer contracts', () => {
  const original = JSON.parse(readFileSync('examples/studio-blocks-sidebands.gr4s', 'utf8'));
  const legacy = structuredClone(original);
  legacy.version = 1;
  for (const node of legacy.graph.nodes) delete node.stream;
  for (const panel of legacy.metadata.studio.panels) delete panel.visualizationId;
  writeFileSync(input, JSON.stringify(legacy));
  run();
  expect(JSON.parse(readFileSync(output, 'utf8'))).toEqual(original);
  expect(() => run(input)).toThrow(/EEXIST/);
  expect(JSON.parse(readFileSync(input, 'utf8'))).toEqual(legacy);
});

it('fills implicit views, preserves hidden panels and resolves old layout aliases', () => {
  const node = { blockType: 'gr::studio::StudioSeriesSink<float32>', position: { x: 0, y: 0 },
    parameters: { label: { kind: 'expression', value: 'old' }, size: { kind: 'expression', expr: 'n' } } };
  const legacy = {
    format: 'gr4-studio.graph', version: 1,
    metadata: { name: 'Old', studio: {
      panels: [{ id: 'custom', nodeId: 'a', kind: 'series', visible: false, previewOnCanvas: false }],
      layout: { version: 2, root: { kind: 'pane', panelId: 'studio-panel:a' }, activePanelId: 'studio-panel:a' },
    } },
    graph: { nodes: [{ ...node, id: 'a' }, { ...node, id: 'b' }], edges: [] },
  };
  writeFileSync(input, JSON.stringify(legacy));
  const path = join(folder, 'implicit.gr4s');
  run(path);
  const { metadata: { studio }, graph } = JSON.parse(readFileSync(path, 'utf8'));
  expect(studio.panels).toMatchObject([
    { id: 'custom', visible: false, visualizationId: 'builtin.series' },
    { id: 'studio-panel:b', visible: true, visualizationId: 'builtin.series' },
  ]);
  expect(studio.layout.activePanelId).toBe('custom');
  expect(graph.nodes[0].parameters).toEqual({ label: { kind: 'literal', value: 'old' }, size: node.parameters.size });
  legacy.graph.nodes[0].blockType = 'vendor::StudioSeriesSink<float32>';
  writeFileSync(input, JSON.stringify(legacy));
  expect(() => run(join(folder, 'unknown.gr4s'))).toThrow(/Cannot map panel "custom"/);
});

it('captures legacy persistence for saved and generated panels once', () => {
  const node = { blockType: 'gr::studio::StudioPowerSpectrumSink<float32>', position: { x: 0, y: 0 },
    parameters: { persistence: { kind: 'literal', value: true } } };
  writeFileSync(input, JSON.stringify({
    format: 'gr4-studio.graph', version: 1, metadata: { name: 'Old', studio: {
      panels: [{ id: 'legacy', nodeId: 'a', kind: 'series2d', visible: true, previewOnCanvas: false }],
    } }, graph: { nodes: [{ ...node, id: 'a' }, { ...node, id: 'b' }], edges: [] },
  }));
  const path = join(folder, 'persistent.gr4s');
  run(path);
  const panels = JSON.parse(readFileSync(path, 'utf8')).metadata.studio.panels;
  expect(panels.map(p => p.visualizationId)).toEqual(['builtin.phosphor', 'builtin.phosphor']);
});
