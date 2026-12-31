import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { startDesktopAppServer } from './app-server.mjs';

it('serves only explicitly approved module bytes and confines runtime responses to data', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'gr4-approved-assets-'));
  const backend = createServer((_req, res) => res.writeHead(200, { 'Content-Type': 'text/javascript' }).end('export {}'));
  await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
  const server = await startDesktopAppServer({ staticRoot: root, extensionRoot: root,
    backendBaseUrl: 'http://127.0.0.1:' + backend.address().port });
  try {
    const id = 'org.test.module';
    const version = '1.0.0';
    const dir = path.join(root, id, version);
    await mkdir(dir, { recursive: true });
    const manifest = JSON.stringify({ id, version, schemaVersion: 2, visualizations: [{ entry: 'view.mjs' }] });
    const script = 'export function mount() {}';
    await writeFile(path.join(dir, 'manifest.json'), manifest);
    await writeFile(path.join(dir, 'view.mjs'), script);
    const get = file => fetch(server.origin + '/studio-extensions/' + id + '/' + version + '/' + file);
    expect((await get('view.mjs')).status).toBe(404);
    const sha = bytes => createHash('sha256').update(bytes).digest('hex');
    await writeFile(path.join(root, 'index.json'), JSON.stringify({
      schemaVersion: 1, enabled: [{ id, version, approvedFiles: { 'manifest.json': sha(manifest), 'view.mjs': sha(script) } }],
    }));
    const response = await get('view.mjs');
    expect(response.headers.get('Content-Type')).toMatch(/^text\/javascript/);
    expect(await response.text()).toBe(script);
    for (const bad of ['%2e%2e%2fview.mjs', 'nested/view.mjs', 'another.mjs']) expect((await get(bad)).status).toBe(404);
    await writeFile(path.join(dir, 'view.mjs'), script + '\n');
    expect((await get('view.mjs')).status).toBe(404);
    await writeFile(path.join(dir, 'view.mjs'), script);
    await writeFile(path.join(dir, 'manifest.json'), manifest + '\n');
    expect((await get('view.mjs')).status).toBe(404);
    expect((await get('manifest.json')).status).toBe(404);
    const data = await fetch(server.origin + '/api/blocks');
    expect(data.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(data.headers.get('X-Content-Type-Options')).toBe('nosniff');
  } finally {
    await server.close();
    backend.close();
    await rm(root, { recursive: true, force: true });
  }
});
